import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { EventEnvelope } from '../../../contracts/event-envelope.js';
import { createChannelConnection } from '../../../platform/connections/connection-store.js';
import { createSilentLogger } from '../../../testing/silent-logger.js';
import { startTestIngress, type TestIngress } from '../../../testing/start-test-ingress.js';
import { createTestPool, resetTestDatabase, WORKSPACE_A } from '../../../testing/test-database.js';
import { runWorkerCycle } from '../../../worker/run-worker-cycle.js';
import { createDefaultAdapterRegistry } from '../../default-adapter-registry.js';
import { signMetaPayload } from '../meta-whatsapp.adapter.js';
import { whatsappPayload } from './whatsapp-fixtures.js';

const pool = createTestPool();
const CONNECTION = 'aaaaaaaa-0000-4000-8000-0000000000f1';
const environment = { CTA_TEST_WHATSAPP_APP_SECRET: 'synthetic-app-secret', CTA_TEST_WHATSAPP_VERIFY_TOKEN: 'verify-me' };
let ingress: TestIngress;

const webhookUrl = (query = '') => `${ingress.baseUrl}/ingress/v1/connections/${CONNECTION}/webhook${query}`;

describe('WhatsApp webhooks through the ingress and worker', () => {
  beforeEach(async () => {
    await resetTestDatabase(pool);
    await createChannelConnection(pool, {
      id: CONNECTION,
      workspaceId: WORKSPACE_A,
      adapterKey: 'meta-whatsapp',
      displayName: 'WhatsApp test number',
      state: 'connected',
      webhookSecretRef: 'env:CTA_TEST_WHATSAPP_APP_SECRET',
      settings: { verifyTokenRef: 'env:CTA_TEST_WHATSAPP_VERIFY_TOKEN' },
    });
    ingress = await startTestIngress(pool, environment);
  });
  afterEach(() => ingress.close());
  afterAll(() => pool.end());

  it('completes the subscription challenge with the configured verify token', async () => {
    const ok = await fetch(webhookUrl('?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=42'));
    const wrong = await fetch(webhookUrl('?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=42'));

    expect([ok.status, await ok.text()]).toEqual([200, '42']);
    expect(wrong.status).toBe(403);
  });

  it('stores a redelivered webhook once and emits message, consent and delivery events', async () => {
    const rawBody = whatsappPayload({
      messages: [{ id: 'wamid.9', from: '4915100000000', timestamp: '1796540400', type: 'text', text: { body: 'stop' } }],
      statuses: [{ id: 'wamid.out-9', status: 'delivered', timestamp: '1796540500', recipient_id: '4915100000000' }],
    });
    const post = () =>
      fetch(webhookUrl(), { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': signMetaPayload('synthetic-app-secret', rawBody) }, body: rawBody });

    expect((await post()).status).toBe(202);
    expect((await post()).status).toBe(200);

    const published: EventEnvelope[] = [];
    await runWorkerCycle({ pool, adapterRegistry: createDefaultAdapterRegistry(), publisher: { publish: async (envelope) => void published.push(envelope) }, logger: createSilentLogger() });

    expect(published.map((envelope) => envelope.type)).toEqual(['comm.message.received', 'comm.consent.changed', 'comm.delivery.changed']);
    expect(published.every((envelope) => envelope.tenantid === WORKSPACE_A)).toBe(true);
  });
});
