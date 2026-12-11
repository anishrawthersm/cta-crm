import { randomUUID } from 'node:crypto';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createEventEnvelope, type EventEnvelope } from '../../../contracts/event-envelope.js';
import { withTenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { createSilentLogger } from '../../../testing/silent-logger.js';
import { createTestPool, resetTestDatabase, WORKSPACE_A, WORKSPACE_B } from '../../../testing/test-database.js';
import { createWebhookFanOutPublisher, createWebhookSubscription, deliverDueWebhooks, finishWebhookRotation, listWorkspacesWithDueWebhooks, MAX_WEBHOOK_ATTEMPTS, rotateWebhookSecret } from '../webhook.service.js';
import { verifyWebhook } from '../webhook-signature.js';

const pool = createTestPool();
const logger = createSilentLogger();
const ENVIRONMENT = { CTA_WEBHOOK_ALLOW_INSECURE_LOCAL: 'true', CTA_WEBHOOK_SECRET_A: 'first-secret', CTA_WEBHOOK_SECRET_B: 'second-secret' };

type Received = { headers: IncomingHttpHeaders; body: string };
let server: Server;
let received: Received[];
let statuses: number[];
let url: string;

const event = (type: 'comm.delivery.changed' | 'comm.message.received' = 'comm.delivery.changed', data: Record<string, unknown> = { status: 'provider_accepted' }, tenantid = WORKSPACE_A): EventEnvelope =>
  createEventEnvelope({ id: randomUUID(), source: '/test', type, time: new Date().toISOString(), tenantid, correlationid: 'c', data });

const deliver = (now = new Date(Date.now() + 60_000)) => deliverDueWebhooks({ pool, workspaceId: WORKSPACE_A, logger, environment: ENVIRONMENT, now: () => now });
const deliveries = () =>
  withTenantTransaction(pool, WORKSPACE_A, async (client) => (await client.query<{ state: string; attempts: number; last_status: number | null; last_error: string | null; payload: unknown }>('SELECT state, attempts, last_status, last_error, payload FROM cta.webhook_delivery ORDER BY created_at')).rows);

describe('signed outbound webhooks', () => {
  beforeEach(async () => {
    await resetTestDatabase(pool);
    received = [];
    statuses = [];
    server = createServer((request, response) => {
      let body = '';
      request.on('data', (chunk: Buffer) => (body += chunk.toString()));
      request.on('end', () => {
        received.push({ headers: request.headers, body });
        response.writeHead(statuses.shift() ?? 204).end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    url = `http://localhost:${(server.address() as AddressInfo).port}/hook`;
  });
  afterEach(() => new Promise<void>((resolve) => server.close(() => resolve())));
  afterAll(() => pool.end());

  it('fans an event out once per matching subscription and delivers it signed', async () => {
    await createWebhookSubscription(pool, WORKSPACE_A, { name: 'purchase', url, eventTypes: ['comm.delivery.*'], secretRef: 'env:CTA_WEBHOOK_SECRET_A' }, ENVIRONMENT);
    await createWebhookSubscription(pool, WORKSPACE_A, { name: 'consent-only', url, eventTypes: ['comm.consent.changed'], secretRef: 'env:CTA_WEBHOOK_SECRET_B' }, ENVIRONMENT);
    const publisher = createWebhookFanOutPublisher(pool);
    const envelope = event();

    await publisher.publish(envelope);
    await publisher.publish(envelope);
    expect(await listWorkspacesWithDueWebhooks(pool)).toEqual([WORKSPACE_A]);
    expect(await deliver()).toEqual({ delivered: 1, retried: 0, failed: 0 });

    expect(received).toHaveLength(1);
    expect(received[0]?.headers['webhook-id']).toBe(envelope.id);
    expect(verifyWebhook('first-secret', received[0]?.headers as Record<string, string>, received[0]?.body ?? '', new Date())).toBe(true);
    expect(JSON.parse(received[0]?.body ?? '{}')).toMatchObject({ id: envelope.id, type: 'comm.delivery.changed', data: { status: 'provider_accepted' } });
  });

  it('retries server errors, gives up on client errors, and stops after the attempt limit', async () => {
    await createWebhookSubscription(pool, WORKSPACE_A, { name: 'erp', url, eventTypes: ['*'], secretRef: 'env:CTA_WEBHOOK_SECRET_A' }, ENVIRONMENT);
    const publisher = createWebhookFanOutPublisher(pool);
    await publisher.publish(event());
    statuses.push(503);
    expect(await deliver()).toEqual({ delivered: 0, retried: 1, failed: 0 });
    statuses.push(400);
    expect(await deliver(new Date(Date.now() + 86_400_000))).toEqual({ delivered: 0, retried: 0, failed: 1 });
    expect((await deliveries())[0]).toMatchObject({ state: 'failed', attempts: 2, last_status: 400 });

    await publisher.publish(event());
    for (let attempt = 1; attempt <= MAX_WEBHOOK_ATTEMPTS; attempt += 1) {
      statuses.push(500);
      await deliver(new Date(Date.now() + attempt * 86_400_000));
    }
    expect((await deliveries())[1]).toMatchObject({ state: 'failed', attempts: MAX_WEBHOOK_ATTEMPTS, last_status: 500 });
  });

  it('never sends message content by default or anything about the excluded party', async () => {
    await createWebhookSubscription(pool, WORKSPACE_A, { name: 'all', url, eventTypes: ['*'], secretRef: 'env:CTA_WEBHOOK_SECRET_A' }, ENVIRONMENT);
    const publisher = createWebhookFanOutPublisher(pool);
    await publisher.publish(event('comm.message.received', { channel: 'email', text: 'Quote 500 kg', from: { address: 'buyer@example.com' } }));
    await publisher.publish(event('comm.message.received', { channel: 'email', text: 'About SA Rawther Spices' }));

    await deliver();

    expect(received).toHaveLength(1);
    expect(JSON.parse(received[0]?.body ?? '{}').data).toEqual({ channel: 'email' });
    expect((await deliveries())[1]).toMatchObject({ state: 'skipped', last_error: 'excluded_party' });
    expect(JSON.stringify((await deliveries())[1]?.payload)).not.toMatch(/rawther/i);
  });

  it('signs with both secrets during a rotation and keeps subscriptions inside their workspace', async () => {
    await createWebhookSubscription(pool, WORKSPACE_A, { name: 'purchase', url, eventTypes: ['*'], secretRef: 'env:CTA_WEBHOOK_SECRET_A' }, ENVIRONMENT);
    await rotateWebhookSecret(pool, WORKSPACE_A, 'purchase', 'env:CTA_WEBHOOK_SECRET_B');
    const publisher = createWebhookFanOutPublisher(pool);
    await publisher.publish(event());
    await publisher.publish(event('comm.delivery.changed', {}, WORKSPACE_B));
    await deliver();

    const headers = received[0]?.headers as Record<string, string>;
    expect(verifyWebhook('first-secret', headers, received[0]?.body ?? '', new Date())).toBe(true);
    expect(verifyWebhook('second-secret', headers, received[0]?.body ?? '', new Date())).toBe(true);

    await finishWebhookRotation(pool, WORKSPACE_A, 'purchase');
    await publisher.publish(event());
    await deliver();
    expect(verifyWebhook('first-secret', received[1]?.headers as Record<string, string>, received[1]?.body ?? '', new Date())).toBe(false);
    expect(received).toHaveLength(2);
    await expect(createWebhookSubscription(pool, WORKSPACE_A, { name: 'plain', url: 'http://agents.example/hook', eventTypes: ['*'], secretRef: 'env:X' }, ENVIRONMENT)).rejects.toThrow('HTTPS');
    await expect(createWebhookSubscription(pool, WORKSPACE_A, { name: 'raw-secret', url, eventTypes: ['*'], secretRef: 'hunter2' }, ENVIRONMENT)).rejects.toThrow();
  });
});
