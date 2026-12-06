import { createLogger } from '../logging/logger.js';
import { createDatabasePool } from './create-database-pool.js';
import { runMigrations } from './migrate.js';

const logger = createLogger({ service: 'cta-migrate' });
const pool = createDatabasePool();

try {
  const { applied } = await runMigrations(pool);
  logger.info('CTA migrations complete', { applied });
} catch (error) {
  logger.error('CTA migrations failed', { error });
  process.exitCode = 1;
} finally {
  await pool.end();
}
