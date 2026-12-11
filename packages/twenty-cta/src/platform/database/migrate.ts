import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import type { Pool } from 'pg';

export const MIGRATIONS_DIRECTORY = fileURLToPath(
  new URL('./migrations/', import.meta.url),
);

// Arbitrary constant shared by every migrator process so only one runs at a time.
const MIGRATION_ADVISORY_LOCK_ID = 7_301_955_002;

export type Migration = { version: string; sql: string; checksum: string };

export class MigrationChecksumError extends Error {
  constructor(readonly version: string) {
    super(`Applied migration ${version} was modified after it ran`);
    this.name = 'MigrationChecksumError';
  }
}

export const loadMigrations = async (
  directory: string = MIGRATIONS_DIRECTORY,
): Promise<Migration[]> => {
  const fileNames = (await readdir(directory))
    .filter((fileName) => /^\d{4}_[a-z0-9_]+\.sql$/.test(fileName))
    .sort();

  return Promise.all(
    fileNames.map(async (fileName) => {
      const sql = await readFile(`${directory}${fileName}`, 'utf8');

      return {
        version: fileName.replace(/\.sql$/, ''),
        sql,
        checksum: createHash('sha256').update(sql).digest('hex'),
      };
    }),
  );
};

export const runMigrations = async (
  pool: Pool,
  directory: string = MIGRATIONS_DIRECTORY,
): Promise<{ applied: string[] }> => {
  const migrations = await loadMigrations(directory);
  const client = await pool.connect();
  const applied: string[] = [];

  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_ADVISORY_LOCK_ID]);
    await client.query('CREATE SCHEMA IF NOT EXISTS cta');
    await client.query(`
      CREATE TABLE IF NOT EXISTS cta.schema_migration (
        version text PRIMARY KEY,
        checksum text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      )`);

    const { rows } = await client.query<{ version: string; checksum: string }>(
      'SELECT version, checksum FROM cta.schema_migration',
    );
    const appliedChecksums = new Map(rows.map((row) => [row.version, row.checksum]));

    for (const migration of migrations) {
      const appliedChecksum = appliedChecksums.get(migration.version);

      if (appliedChecksum !== undefined) {
        if (appliedChecksum !== migration.checksum) {
          throw new MigrationChecksumError(migration.version);
        }
        continue;
      }

      await client.query('BEGIN');
      try {
        await client.query(migration.sql);
        await client.query(
          'INSERT INTO cta.schema_migration (version, checksum) VALUES ($1, $2)',
          [migration.version, migration.checksum],
        );
        await client.query('COMMIT');
        applied.push(migration.version);
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    }
  } finally {
    await client
      .query('SELECT pg_advisory_unlock($1)', [MIGRATION_ADVISORY_LOCK_ID])
      .catch(() => undefined);
    client.release();
  }

  return { applied };
};

export const getPendingMigrations = async (
  pool: Pool,
  directory: string = MIGRATIONS_DIRECTORY,
): Promise<string[]> => {
  const migrations = await loadMigrations(directory);
  const { rows } = await pool.query<{ exists: boolean }>(
    "SELECT to_regclass('cta.schema_migration') IS NOT NULL AS exists",
  );

  if (rows[0]?.exists !== true) {
    return migrations.map((migration) => migration.version);
  }

  const { rows: appliedRows } = await pool.query<{ version: string }>(
    'SELECT version FROM cta.schema_migration',
  );
  const appliedVersions = new Set(appliedRows.map((row) => row.version));

  return migrations
    .map((migration) => migration.version)
    .filter((version) => !appliedVersions.has(version));
};
