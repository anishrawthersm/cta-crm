import { setTimeout as sleep } from 'node:timers/promises';

import { createAiEnrichingPublisher } from '../ai/ai-enriching.publisher.js';
import { createAiGateway, readAiGatewayConfig } from '../ai/ai-gateway.js';
import { parseModelPrices } from '../ai/model-catalog.js';
import { createAnthropicMessagesProvider } from '../ai/providers/anthropic-messages.provider.js';
import { createDefaultAdapterRegistry } from '../connectors/default-adapter-registry.js';
import { resolveCredentialReference } from '../platform/credentials/credential-reference.js';
import { createDatabasePool } from '../platform/database/create-database-pool.js';
import { createLogger } from '../platform/logging/logger.js';
import { createLogEventPublisher, type EventPublisher } from '../platform/outbox/outbox-relay.js';
import { composePublishers, createTwentyAppRoutePublisher } from '../platform/outbox/twenty-app-route.publisher.js';
import { runMailSyncCycle } from './run-mail-sync-cycle.js';
import { runWorkerCycle } from './run-worker-cycle.js';

const logger = createLogger({ service: 'cta-worker' });
const pool = createDatabasePool();
const adapterRegistry = createDefaultAdapterRegistry();
const idleDelayMs = Number(process.env.CTA_WORKER_IDLE_DELAY_MS ?? 1000);
const mailSyncIntervalMs = Number(process.env.CTA_MAIL_SYNC_INTERVAL_MS ?? 120_000);

const buildPublisher = (): EventPublisher => {
  const publishers: EventPublisher[] = [createLogEventPublisher(logger)];
  const apiUrl = process.env.CTA_TWENTY_API_URL;
  const apiKey = process.env.CTA_TWENTY_API_KEY;

  if (apiUrl && apiKey) {
    const appRoute = createTwentyAppRoutePublisher({
      apiUrl,
      apiKey,
      routePath: '/s/enquiries/ingest',
      accepts: (envelope) => envelope.type === 'comm.message.received' && envelope.data.channel === 'email',
    });
    const aiConfig = readAiGatewayConfig(process.env, parseModelPrices(process.env.CTA_AI_MODEL_PRICES));

    publishers.push(
      aiConfig.enabled
        ? createAiEnrichingPublisher(
            appRoute,
            createAiGateway({
              pool,
              provider: createAnthropicMessagesProvider({ apiKey: resolveCredentialReference('env:CTA_ANTHROPIC_API_KEY') }),
              config: aiConfig,
              logger,
            }),
            logger,
          )
        : appRoute,
    );
  }

  return composePublishers(publishers);
};

const publisher = buildPublisher();
let running = true;
let lastMailSyncAt = 0;

const stop = () => {
  logger.info('CTA worker stopping');
  running = false;
};

process.on('SIGTERM', stop);
process.on('SIGINT', stop);

logger.info('CTA worker started', { mailSyncIntervalMs });

while (running) {
  try {
    if (Date.now() - lastMailSyncAt >= mailSyncIntervalMs) {
      lastMailSyncAt = Date.now();
      await runMailSyncCycle({ pool, logger });
    }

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
