import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { createTestPool, dropCtaSchema } from '../../../testing/test-database.js';
import {
  getPendingMigrations,
  MIGRATIONS_DIRECTORY,
  MigrationChecksumError,
  runMigrations,
} from '../migrate.js';

const pool = createTestPool();

describe('CTA migrations', () => {
  beforeEach(() => dropCtaSchema(pool));
  afterAll(() => pool.end());

  it('applies every migration on a fresh database and is a no-op on rerun', async () => {
    expect(await getPendingMigrations(pool)).toEqual(['0001_foundation', '0002_mail_sync', '0003_ai_gateway', '0004_consent', '0005_outbound_email', '0006_outbound_messaging', '0007_webhooks', '0008_erasure', '0009_lead_capture', '0010_campaign_sends', '0011_service_keys_audit', '0012_operator_controls', '0013_erasure_lead_capture']);

    expect(await runMigrations(pool)).toEqual({ applied: ['0001_foundation', '0002_mail_sync', '0003_ai_gateway', '0004_consent', '0005_outbound_email', '0006_outbound_messaging', '0007_webhooks', '0008_erasure', '0009_lead_capture', '0010_campaign_sends', '0011_service_keys_audit', '0012_operator_controls', '0013_erasure_lead_capture'] });
    expect(await runMigrations(pool)).toEqual({ applied: [] });
    expect(await getPendingMigrations(pool)).toEqual([]);
  });

  it('forces row level security on every tenant table', async () => {
    await runMigrations(pool);

    const { rows } = await pool.query<{
      relname: string;
      relrowsecurity: boolean;
      relforcerowsecurity: boolean;
    }>(
      `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'cta' AND c.relkind = 'r' AND c.relname <> 'schema_migration'
       ORDER BY c.relname`,
    );

    expect(rows.map((row) => row.relname)).toEqual([
      'ai_budget',
      'ai_usage_ledger',
      'api_audit',
      'channel_connection',
      'consent_event',
      'delivery_attempt',
      'email_verification',
      'idempotency_record',
      'inbound_receipt',
      'lead_submission',
      'message_attempt',
      'operator_settings_preview',
      'operator_settings_version',
      'outbox_event',
      'service_key',
      'suppression',
      'sync_cursor',
      'webhook_delivery',
      'webhook_subscription',
    ]);
    expect(rows.every((row) => row.relrowsecurity && row.relforcerowsecurity)).toBe(true);
  });

  it('keeps the runtime role away from table ownership and BYPASSRLS', async () => {
    await runMigrations(pool);

    const { rows: roles } = await pool.query<{
      rolname: string;
      rolbypassrls: boolean;
      rolsuper: boolean;
      rolcanlogin: boolean;
    }>(
      "SELECT rolname, rolbypassrls, rolsuper, rolcanlogin FROM pg_roles WHERE rolname IN ('cta_app', 'cta_router') ORDER BY rolname",
    );
    const { rows: owners } = await pool.query<{ tableowner: string }>(
      "SELECT DISTINCT tableowner FROM pg_tables WHERE schemaname = 'cta'",
    );

    expect(roles).toEqual([
      { rolname: 'cta_app', rolbypassrls: false, rolsuper: false, rolcanlogin: false },
      { rolname: 'cta_router', rolbypassrls: false, rolsuper: false, rolcanlogin: false },
    ]);
    expect(owners.map((owner) => owner.tableowner)).not.toContain('cta_app');
  });

  it('refuses to continue when an applied migration file was edited', async () => {
    const directory = `${await mkdtemp(join(tmpdir(), 'cta-migrations-'))}/`;
    const original = await readFile(`${MIGRATIONS_DIRECTORY}0001_foundation.sql`, 'utf8');

    await writeFile(`${directory}0001_foundation.sql`, original);
    await runMigrations(pool, directory);
    await writeFile(`${directory}0001_foundation.sql`, `${original}\n-- edited\n`);

    await expect(runMigrations(pool, directory)).rejects.toBeInstanceOf(MigrationChecksumError);
  });
});
