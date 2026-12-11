import { createDefaultAdapterRegistry } from '../connectors/default-adapter-registry.js';
import { createDatabasePool } from '../platform/database/create-database-pool.js';
import { createLogger } from '../platform/logging/logger.js';
import { createIngressServer, DEFAULT_MAX_WEBHOOK_BYTES } from './create-ingress-server.js';

const logger = createLogger({ service: 'cta-ingress' });
const pool = createDatabasePool();
const port = Number(process.env.CTA_INGRESS_PORT ?? 3010);

const server = createIngressServer({
  pool,
  adapterRegistry: createDefaultAdapterRegistry(),
  logger,
  maxWebhookBytes: Number(process.env.CTA_INGRESS_MAX_BODY_BYTES ?? DEFAULT_MAX_WEBHOOK_BYTES),
});

server.listen(port, () => logger.info('CTA ingress listening', { port }));

const shutdown = () => {
  logger.info('CTA ingress shutting down');
  server.close(() => {
    void pool.end();
  });
};

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
