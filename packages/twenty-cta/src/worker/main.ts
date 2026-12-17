import { setTimeout as sleep } from 'node:timers/promises';

import { createAiEnrichingPublisher } from '../ai/ai-enriching.publisher.js';
import { createAiGateway, readAiGatewayConfig, type AiGateway } from '../ai/ai-gateway.js';
import { summarizeCompanies } from '../ai/jobs/summarize-companies.job.js';
import { parseModelPrices } from '../ai/model-catalog.js';
import { createAnthropicMessagesProvider } from '../ai/providers/anthropic-messages.provider.js';
import { createDefaultAdapterRegistry } from '../connectors/default-adapter-registry.js';
import { createConsentRecordingPublisher } from '../domain/consent/consent-recording.publisher.js';
import { resolveCredentialReference } from '../platform/credentials/credential-reference.js';
import { createDatabasePool } from '../platform/database/create-database-pool.js';
import { createLogger } from '../platform/logging/logger.js';
import { createLogEventPublisher, type EventPublisher } from '../platform/outbox/outbox-relay.js';
import { createTwentyGraphqlClient } from '../platform/twenty/twenty-graphql.client.js';
import { composePublishers, createTwentyAppRoutePublisher } from '../platform/outbox/twenty-app-route.publisher.js';
import { createDeliveryFeedbackPublisher } from '../outbound/email/delivery-feedback.publisher.js';
import { createEmailProviderForConnection } from '../outbound/email/email-provider-factory.js';
import { processPayloadCipher } from '../platform/crypto/payload-cipher.js';
import { createMessagingProviderForConnection } from '../outbound/messaging/messaging-provider-factory.js';
import { runEmailDispatchCycle } from './run-email-dispatch-cycle.js';
import { runMessageDispatchCycle } from './run-message-dispatch-cycle.js';
import { runWebhookDeliveryCycle } from './run-webhook-delivery-cycle.js';
import { createWebhookFanOutPublisher } from '../outbound/webhooks/webhook.service.js';
import { runMailSyncCycle } from './run-mail-sync-cycle.js';
import { runWorkerCycle } from './run-worker-cycle.js';

const logger = createLogger({ service: 'cta-worker' });
const pool = createDatabasePool();
const adapterRegistry = createDefaultAdapterRegistry();
const idleDelayMs = Number(process.env.CTA_WORKER_IDLE_DELAY_MS ?? 1000);
const mailSyncIntervalMs = Number(process.env.CTA_MAIL_SYNC_INTERVAL_MS ?? 120_000);

const summaryIntervalMs = Number(process.env.CTA_SUMMARY_INTERVAL_MS ?? 86_400_000);
const apiUrl = process.env.CTA_TWENTY_API_URL;
const apiKey = process.env.CTA_TWENTY_API_KEY;
const aiConfig = readAiGatewayConfig(process.env, parseModelPrices(process.env.CTA_AI_MODEL_PRICES));
const aiGateway: AiGateway | undefined = aiConfig.enabled
  ? createAiGateway({
      pool,
      provider: createAnthropicMessagesProvider({ apiKey: resolveCredentialReference('env:CTA_ANTHROPIC_API_KEY') }),
      config: aiConfig,
      logger,
    })
  : undefined;

const buildPublisher = (): EventPublisher => {
  // Webhook fan-out first: it only writes rows (idempotent), so an app-route retry repeats nothing.
  const publishers: EventPublisher[] = [createLogEventPublisher(logger), createWebhookFanOutPublisher(pool)];

  if (apiUrl && apiKey) {
    const appRoute = createTwentyAppRoutePublisher({
      apiUrl,
      apiKey,
      routePath: '/s/enquiries/ingest',
      accepts: (envelope) => (envelope.type === 'comm.message.received' && envelope.data.channel === 'email') || envelope.type === 'crm.lead.captured',
    });
    publishers.push(aiGateway === undefined ? appRoute : createAiEnrichingPublisher(appRoute, aiGateway, logger));
  }

  return createDeliveryFeedbackPublisher(createConsentRecordingPublisher(composePublishers(publishers), pool, logger), pool, logger);
};

const publisher = buildPublisher();
let running = true;
let lastMailSyncAt = 0;
let lastSummaryAt = 0;
const summaryWorkspaceId = process.env.CTA_TWENTY_WORKSPACE_ID;
const twenty = apiUrl && apiKey ? createTwentyGraphqlClient({ apiUrl, apiKey }) : undefined;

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

    if (aiGateway !== undefined && twenty !== undefined && summaryWorkspaceId !== undefined && Date.now() - lastSummaryAt >= summaryIntervalMs) {
      lastSummaryAt = Date.now();
      await summarizeCompanies({ twenty, gateway: aiGateway, workspaceId: summaryWorkspaceId, since: new Date(Date.now() - summaryIntervalMs), logger });
    }

    await runEmailDispatchCycle({
      pool,
      logger,
      providerFor: (connection) => createEmailProviderForConnection(connection),
      cipher: processPayloadCipher(),
      publicBaseUrl: process.env.CTA_PUBLIC_BASE_URL,
    });

    await runMessageDispatchCycle({ pool, logger, providerFor: (connection) => createMessagingProviderForConnection(connection) });
    await runWebhookDeliveryCycle({ pool, logger });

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
