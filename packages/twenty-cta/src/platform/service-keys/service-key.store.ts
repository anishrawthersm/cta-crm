import type { Pool } from 'pg';
import { z } from 'zod';

import { withTenantTransaction } from '../database/tenant-transaction.js';
import {
  DEFAULT_KEY_LIFETIME_DAYS,
  generateServiceKey,
  isServiceKeyScope,
  keyStatus,
  MAX_KEY_LIFETIME_DAYS,
  type KeyStatus,
} from './service-key.js';

const DAY_MS = 86_400_000;

const createSchema = z.object({
  name: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/, 'Use lower-case letters, digits, dots, dashes or underscores'),
  scopes: z.array(z.string().refine(isServiceKeyScope, 'Unknown scope')).min(1),
  lifetimeDays: z.number().int().min(1).max(MAX_KEY_LIFETIME_DAYS).default(DEFAULT_KEY_LIFETIME_DAYS),
  createdBy: z.string().min(1).max(200),
});

export type CreateServiceKeyInput = z.input<typeof createSchema>;

export type ServiceKeySummary = {
  id: string;
  name: string;
  scopes: string[];
  createdBy: string;
  createdAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
  lastUsedAt: Date | null;
  status: KeyStatus;
};

type ServiceKeyRow = {
  id: string; name: string; scopes: string[]; created_by: string; created_at: Date; expires_at: Date;
  revoked_at: Date | null; last_used_at: Date | null; key_hash: string;
};

const toSummary = (row: ServiceKeyRow, now: Date): ServiceKeySummary => ({
  id: row.id,
  name: row.name,
  scopes: row.scopes,
  createdBy: row.created_by,
  createdAt: row.created_at,
  expiresAt: row.expires_at,
  revokedAt: row.revoked_at,
  lastUsedAt: row.last_used_at,
  status: keyStatus({ expiresAt: row.expires_at, revokedAt: row.revoked_at }, now),
});

// The plain key is returned here once and never stored.
export const createServiceKey = (pool: Pool, workspaceId: string, input: CreateServiceKeyInput, now = new Date()) =>
  withTenantTransaction(pool, workspaceId, async (client) => {
    const command = createSchema.parse(input);
    const generated = generateServiceKey();
    const expiresAt = new Date(now.getTime() + command.lifetimeDays * DAY_MS);
    await client.query(
      'INSERT INTO cta.service_key (id, workspace_id, name, key_hash, scopes, created_by, created_at, expires_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
      [generated.id, workspaceId, command.name, generated.keyHash, [...new Set(command.scopes)].sort(), command.createdBy, now, expiresAt],
    );
    return { id: generated.id, name: command.name, key: generated.key, expiresAt };
  });

export const listServiceKeys = (pool: Pool, workspaceId: string, now = new Date()) =>
  withTenantTransaction(pool, workspaceId, async (client) => {
    const { rows } = await client.query<ServiceKeyRow>('SELECT * FROM cta.service_key ORDER BY created_at, name');
    return rows.map((row) => toSummary(row, now));
  });

// Revokes the live key with that name (or that id); takes effect on the next request.
export const revokeServiceKey = (pool: Pool, workspaceId: string, nameOrId: string, now = new Date()) =>
  withTenantTransaction(pool, workspaceId, async (client) => {
    const byId = z.uuid().safeParse(nameOrId).success;
    const { rowCount } = await client.query(
      `UPDATE cta.service_key SET revoked_at = $2 WHERE revoked_at IS NULL AND ${byId ? 'id = $1::uuid' : 'name = $1'}`,
      [nameOrId, now],
    );
    return (rowCount ?? 0) > 0;
  });

export type StoredServiceKey = { id: string; name: string; scopes: string[]; keyHash: string; expiresAt: Date; revokedAt: Date | null };

export const findServiceKey = (pool: Pool, workspaceId: string, id: string) =>
  withTenantTransaction(pool, workspaceId, async (client): Promise<StoredServiceKey | undefined> => {
    const { rows } = await client.query<ServiceKeyRow>('SELECT * FROM cta.service_key WHERE id = $1', [id]);
    const row = rows[0];
    return row === undefined ? undefined : { id: row.id, name: row.name, scopes: row.scopes, keyHash: row.key_hash, expiresAt: row.expires_at, revokedAt: row.revoked_at };
  });

export const markServiceKeyUsed = (pool: Pool, workspaceId: string, id: string, now = new Date()) =>
  withTenantTransaction(pool, workspaceId, (client) => client.query('UPDATE cta.service_key SET last_used_at = $2 WHERE id = $1', [id, now]));
