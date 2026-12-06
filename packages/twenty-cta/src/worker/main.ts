import { setTimeout as sleep } from 'node:timers/promises';

import { createDefaultAdapterRegistry } from '../connectors/default-adapter-registry.js';
import { createDatabasePool } from '../platform/database/create-database-pool.js';
import { createLogger } from '../platform/logging/logger.js';
import { createLogEventPublisher } from '../platform/outbox/outbox-relay.js';
import { runWorkerCycle } from './run-worker-cycle.js';

const logger = createLogger({ service: 'cta-worker' });
const pool = createDatabasePool();
const adapterRegistry = createDefaultAdapterRegistry();
const publisher = createLogEventPublisher(logger);
const idleDelayMs = Number(process.env.CTA_WORKER_IDLE_DELAY_MS ?? 1000);
let running = true;

const stop = () => {
  logger.info('CTA worker stopping');
  running = false;
};

process.on('SIGTERM', stop);
process.on('SIGINT', stop);

logger.info('CTA worker started');

while (running) {
  try {
    const result = await runWorkerCycle({ pool, adapterRegistry, publisher, logger });

    if (result.workspaces > 0) {
      logger.info('Worker cycle complete', result);
      continue;
    }
  } catch (error) {
    logger.error('Worker cycle failed', { error });
  }
  await sleep(idleDelayMs);
}

await pool.end();
