import { createAiGateway, readAiGatewayConfig } from '../ai/ai-gateway.js';
import { parseModelPrices } from '../ai/model-catalog.js';
import { createAnthropicMessagesProvider } from '../ai/providers/anthropic-messages.provider.js';
import { resolveCredentialReference } from '../platform/credentials/credential-reference.js';
import { createDefaultAdapterRegistry } from '../connectors/default-adapter-registry.js';
import { createDatabasePool } from '../platform/database/create-database-pool.js';
import { createLogger } from '../platform/logging/logger.js';
import { createIngressServer, DEFAULT_MAX_WEBHOOK_BYTES } from './create-ingress-server.js';

const logger = createLogger({ service: 'cta-ingress' });
const pool = createDatabasePool();
const port = Number(process.env.CTA_INGRESS_PORT ?? 3010);
const aiConfig = readAiGatewayConfig(process.env, parseModelPrices(process.env.CTA_AI_MODEL_PRICES));
// Serves the CTA app's command planner and document reader; same budgets and ledger as the worker.
const aiGateway = aiConfig.enabled
  ? createAiGateway({ pool, provider: createAnthropicMessagesProvider({ apiKey: resolveCredentialReference('env:CTA_ANTHROPIC_API_KEY') }), config: aiConfig, logger })
  : undefined;

const server = createIngressServer({
  pool,
  adapterRegistry: createDefaultAdapterRegistry(),
  logger,
  maxWebhookBytes: Number(process.env.CTA_INGRESS_MAX_BODY_BYTES ?? DEFAULT_MAX_WEBHOOK_BYTES),
  aiGateway,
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
