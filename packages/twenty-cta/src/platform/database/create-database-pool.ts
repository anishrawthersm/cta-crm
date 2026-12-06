import pg from 'pg';

import { resolveCredentialReference } from '../credentials/credential-reference.js';

export const createDatabasePool = (
  environment: Record<string, string | undefined> = process.env,
): pg.Pool =>
  new pg.Pool({
    connectionString: resolveCredentialReference(
      'env:CTA_DATABASE_URL',
      environment,
    ),
    max: Number(environment.CTA_DATABASE_POOL_SIZE ?? 10),
    application_name: 'twenty-cta',
  });
