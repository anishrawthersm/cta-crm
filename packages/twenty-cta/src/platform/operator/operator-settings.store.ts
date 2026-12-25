import type { Pool, PoolClient } from 'pg';

import {
  applyPause,
  applyResume,
  applySettingsChange,
  DEFAULT_OPERATOR_SETTINGS,
  diffSettings,
  operatorSettingsSchema,
  type OperatorSettings,
  type PauseTarget,
  type SettingsChange,
  type SettingsDiffLine,
} from '../../domain/policy/operator-controls.js';
import { withTenantTransaction } from '../database/tenant-transaction.js';

export const PREVIEW_LIFETIME_MS = 60 * 60_000;

export type SettingsVersion = {
  version: number; settings: OperatorSettings; diff: SettingsDiffLine[]; changeKind: 'pause' | 'resume' | 'publish' | 'restore';
  restoredFrom: number | null; note: string; createdBy: string; principal: string; createdAt: string;
};

type VersionRow = { version: number; settings: unknown; diff: SettingsDiffLine[]; change_kind: SettingsVersion['changeKind']; restored_from: number | null; note: string; created_by: string; principal: string; created_at: Date };

const toVersion = (row: VersionRow): SettingsVersion => ({
  version: row.version, settings: operatorSettingsSchema.parse(row.settings), diff: row.diff, changeKind: row.change_kind,
  restoredFrom: row.restored_from, note: row.note, createdBy: row.created_by, principal: row.principal, createdAt: row.created_at.toISOString(),
});

export const readCurrentSettings = async (client: PoolClient): Promise<{ version: number; settings: OperatorSettings }> => {
  const { rows } = await client.query<{ version: number; settings: unknown }>('SELECT version, settings FROM cta.operator_settings_version ORDER BY version DESC LIMIT 1');
  const row = rows[0];
  return row === undefined ? { version: 0, settings: DEFAULT_OPERATOR_SETTINGS } : { version: row.version, settings: operatorSettingsSchema.parse(row.settings) };
};

// Serialises every settings change in a workspace so version numbers never collide.
const lockSettings = (client: PoolClient, workspaceId: string) =>
  client.query("SELECT pg_advisory_xact_lock(hashtextextended('cta-operator-settings:' || $1, 0))", [workspaceId]);

type NewVersion = { settings: OperatorSettings; diff: SettingsDiffLine[]; changeKind: SettingsVersion['changeKind']; restoredFrom?: number | null; note: string; createdBy: string; principal: string };

const insertVersion = async (client: PoolClient, workspaceId: string, version: number, change: NewVersion) => {
  await client.query(
    `INSERT INTO cta.operator_settings_version (workspace_id, version, settings, diff, change_kind, restored_from, note, created_by, principal)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [workspaceId, version, JSON.stringify(change.settings), JSON.stringify(change.diff), change.changeKind, change.restoredFrom ?? null, change.note, change.createdBy, change.principal],
  );
};

// Waiting sends are released on any change; one still covered by a pause is simply held again.
const releasePausedSends = async (client: PoolClient) => {
  const email = await client.query("UPDATE cta.delivery_attempt SET next_attempt_at = now() WHERE state IN ('scheduled', 'queued') AND eligibility->>'reason' LIKE 'paused\\_%'");
  const messages = await client.query("UPDATE cta.message_attempt SET next_attempt_at = now() WHERE state IN ('scheduled', 'queued') AND eligibility->>'reason' LIKE 'paused\\_%'");
  return (email.rowCount ?? 0) + (messages.rowCount ?? 0);
};

export type PauseChange =
  | { kind: 'pause'; target: PauseTarget; reason: string; actor: string; principal: string }
  | { kind: 'resume'; target: PauseTarget; reason?: string | undefined; actor: string; principal: string };

export type PauseChangeResult = { outcome: 'paused' | 'already_paused' | 'resumed' | 'not_paused'; version: number; released: number };

// Pauses take effect at once (an emergency stop must not wait for a preview); each one is still a new version with its diff.
export const changePause = (pool: Pool, workspaceId: string, change: PauseChange, now: Date = new Date()): Promise<PauseChangeResult> =>
  withTenantTransaction(pool, workspaceId, async (client) => {
    await lockSettings(client, workspaceId);
    const current = await readCurrentSettings(client);
    const next = change.kind === 'pause'
      ? applyPause(current.settings, { ...change.target, reason: change.reason, by: change.actor, at: now.toISOString() })
      : applyResume(current.settings, change.target);
    const diff = diffSettings(current.settings, next);
    if (diff.length === 0) return { outcome: change.kind === 'pause' ? 'already_paused' : 'not_paused', version: current.version, released: 0 };

    const version = current.version + 1;
    await insertVersion(client, workspaceId, version, {
      settings: next, diff, changeKind: change.kind, note: change.reason ?? 'resumed', createdBy: change.actor, principal: change.principal,
    });
    const released = change.kind === 'resume' ? await releasePausedSends(client) : 0;
    return { outcome: change.kind === 'pause' ? 'paused' : 'resumed', version, released };
  });

export type PreviewRequest = { change?: SettingsChange | undefined; restoreVersion?: number | undefined; actor: string };

export type PreviewResult =
  | { outcome: 'previewed'; previewId: string; baseVersion: number; restoredFrom: number | null; diff: SettingsDiffLine[]; settings: OperatorSettings; expiresAt: string }
  | { outcome: 'no_change'; baseVersion: number }
  | { outcome: 'unknown_version' };

export const previewSettingsChange = (pool: Pool, workspaceId: string, request: PreviewRequest, now: Date = new Date()): Promise<PreviewResult> =>
  withTenantTransaction(pool, workspaceId, async (client) => {
    const current = await readCurrentSettings(client);
    let next: OperatorSettings;
    if (request.restoreVersion === undefined) {
      next = applySettingsChange(current.settings, request.change ?? {});
    } else if (request.restoreVersion === 0) {
      next = DEFAULT_OPERATOR_SETTINGS;
    } else {
      const { rows } = await client.query<{ settings: unknown }>('SELECT settings FROM cta.operator_settings_version WHERE version = $1', [request.restoreVersion]);
      if (rows[0] === undefined) return { outcome: 'unknown_version' };
      next = operatorSettingsSchema.parse(rows[0].settings);
    }
    const diff = diffSettings(current.settings, next);
    if (diff.length === 0) return { outcome: 'no_change', baseVersion: current.version };

    const expiresAt = new Date(now.getTime() + PREVIEW_LIFETIME_MS);
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO cta.operator_settings_preview (workspace_id, base_version, settings, diff, restored_from, created_by, created_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [workspaceId, current.version, JSON.stringify(next), JSON.stringify(diff), request.restoreVersion ?? null, request.actor, now, expiresAt],
    );
    return { outcome: 'previewed', previewId: (rows[0] as { id: string }).id, baseVersion: current.version, restoredFrom: request.restoreVersion ?? null, diff, settings: next, expiresAt: expiresAt.toISOString() };
  });

export type PublishResult =
  | { outcome: 'published'; version: number; released: number }
  | { outcome: 'not_found' | 'expired' | 'already_published' }
  | { outcome: 'conflict'; currentVersion: number };

export const publishSettingsPreview = (pool: Pool, workspaceId: string, previewId: string, publisher: { actor: string; note: string; principal: string }, now: Date = new Date()): Promise<PublishResult> =>
  withTenantTransaction(pool, workspaceId, async (client) => {
    await lockSettings(client, workspaceId);
    const { rows } = await client.query<{ base_version: number; settings: unknown; diff: SettingsDiffLine[]; restored_from: number | null; expires_at: Date; published_version: number | null }>(
      'SELECT base_version, settings, diff, restored_from, expires_at, published_version FROM cta.operator_settings_preview WHERE id = $1 FOR UPDATE',
      [previewId],
    );
    const preview = rows[0];
    if (preview === undefined) return { outcome: 'not_found' };
    if (preview.published_version !== null) return { outcome: 'already_published' };
    if (preview.expires_at <= now) return { outcome: 'expired' };
    const current = await readCurrentSettings(client);
    // The diff shown in the preview must still be the diff that gets published.
    if (current.version !== preview.base_version) return { outcome: 'conflict', currentVersion: current.version };

    const version = current.version + 1;
    await insertVersion(client, workspaceId, version, {
      settings: operatorSettingsSchema.parse(preview.settings), diff: preview.diff, changeKind: preview.restored_from === null ? 'publish' : 'restore',
      restoredFrom: preview.restored_from, note: publisher.note, createdBy: publisher.actor, principal: publisher.principal,
    });
    await client.query('UPDATE cta.operator_settings_preview SET published_version = $2 WHERE id = $1', [previewId, version]);
    return { outcome: 'published', version, released: await releasePausedSends(client) };
  });

export const listSettingsVersions = (pool: Pool, workspaceId: string): Promise<SettingsVersion[]> =>
  withTenantTransaction(pool, workspaceId, async (client) => {
    const { rows } = await client.query<VersionRow>('SELECT * FROM cta.operator_settings_version ORDER BY version DESC LIMIT 200');
    return rows.map(toVersion);
  });

export const getCurrentSettings = (pool: Pool, workspaceId: string) => withTenantTransaction(pool, workspaceId, readCurrentSettings);
