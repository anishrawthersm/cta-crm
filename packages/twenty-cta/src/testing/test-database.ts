import pg from 'pg';

import { runMigrations } from '../platform/database/migrate.js';

export const TEST_DATABASE_URL =
  process.env.CTA_TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/cta_test';

export const WORKSPACE_A = '11111111-1111-4111-8111-111111111111';
export const WORKSPACE_B = '22222222-2222-4222-8222-222222222222';

export const createTestPool = (): pg.Pool =>
  new pg.Pool({ connectionString: TEST_DATABASE_URL, max: 5 });

export const dropCtaSchema = async (pool: pg.Pool): Promise<void> => {
  await pool.query('DROP SCHEMA IF EXISTS cta CASCADE');
};

export const resetTestDatabase = async (pool: pg.Pool): Promise<void> => {
  await dropCtaSchema(pool);
  await runMigrations(pool);
};
