import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createDefaultAdapterRegistry } from '../../connectors/default-adapter-registry.js';
import { signTestChannelPayload } from '../../connectors/test-channel/test-channel-signature.js';
import { createChannelConnection } from '../../platform/connections/connection-store.js';
import { withTenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { EventEnvelope } from '../../contracts/event-envelope.js';
import { createSilentLogger } from '../../testing/silent-logger.js';
import { startTestIngress, type TestIngress } from '../../testing/start-test-ingress.js';
import {
  createTestPool,
  resetTestDatabase,
  WORKSPACE_A,
  WORKSPACE_B,
} from '../../testing/test-database.js';
import { runWorkerCycle } from '../../worker/run-worker-cycle.js';

const pool = createTestPool();
const SECRET = 'synthetic-secret-for-tests';
const CONNECTION_A = 'aaaaaaaa-0000-4000-8000-0000000000c1';
const CONNECTION_B = 'bbbbbbbb-0000-4000-8000-0000000000c1';
const environment = { CTA_TEST_WEBHOOK_SECRET: SECRET };
let ingress: TestIngress;

const body = (overrides: Record<string, unknown> = {}) =>
  Buffer.from(
    JSON.stringify({
      eventId: 'evt-42',
      type: 'message.received',
      conversationId: 'thread-7',
      from: 'buyer@example.com',
      text: 'Please quote 200 kg Ashwagandha 5% withanolides CIF Hamburg',
      sentAt: new Date().toISOString(),
      ...overrides,
    }),
  );

const post = (connectionId: string, rawBody: Buffer, headers?: Record<string, string>) =>
  fetch(`${ingress.baseUrl}/ingress/v1/connections/${connectionId}/webhook`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(headers ?? signTestChannelPayload(SECRET, rawBody)),
    },
    body: rawBody,
  });

const countFor = (workspaceId: string) =>
  withTenantTransaction(pool, workspaceId, async (client) => {
    const { rows } = await client.query<{ receipts: string; events: string; duplicates: string }>(
      `SELECT (SELECT count(*) FROM cta.inbound_receipt) AS receipts,
              (SELECT count(*) FROM cta.outbox_event) AS events,
              (SELECT coalesce(sum(duplicate_count), 0) FROM cta.inbound_receipt) AS duplicates`,
    );

    return rows[0];
  });

const drainWorker = async (published: EventEnvelope[]) => {
  for (let cycle = 0; cycle < 3; cycle += 1) {
    await runWorkerCycle({
      pool,
      adapterRegistry: createDefaultAdapterRegistry(),
      publisher: { publish: async (envelope) => void published.push(envelope) },
      logger: createSilentLogger(),
    });
  }
};

describe('synthetic webhook through ingress and worker (milestone 0 exit, AC-03)', () => {
  beforeEach(async () => {
    await resetTestDatabase(pool);
    for (const [id, workspaceId] of [
      [CONNECTION_A, WORKSPACE_A],
      [CONNECTION_B, WORKSPACE_B],
    ] as const) {
      await createChannelConnection(pool, {
        id,
        workspaceId,
        adapterKey: 'test-channel',
        displayName: 'Synthetic inbox',
        state: 'connected',
        webhookSecretRef: 'env:CTA_TEST_WEBHOOK_SECRET',
      });
    }
    ingress = await startTestIngress(pool, environment, 64 * 1024);
  });
  afterEach(() => ingress.close());
  afterAll(() => pool.end());

  it('produces exactly one event after the same webhook is delivered twice', async () => {
    const rawBody = body();

    const first = await post(CONNECTION_A, rawBody);
    const second = await post(CONNECTION_A, rawBody, signTestChannelPayload(SECRET, rawBody));

    expect(first.status).toBe(202);
    expect(await first.json()).toMatchObject({ status: 'accepted' });
    expect(second.status).toBe(200);
    expect(await second.json()).toMatchObject({ status: 'duplicate' });

    const published: EventEnvelope[] = [];
    await drainWorker(published);

    expect(await countFor(WORKSPACE_A)).toEqual({ receipts: '1', events: '1', duplicates: '1' });
    expect(published).toHaveLength(1);
    expect(published[0]).toMatchObject({ type: 'comm.message.received', tenantid: WORKSPACE_A });
  });

  it('dedupes a provider without event IDs by its semantic key', async () => {
    const rawBody = body({ eventId: undefined });

    await post(CONNECTION_A, rawBody);
    await post(CONNECTION_A, rawBody);
    await drainWorker([]);

    expect(await countFor(WORKSPACE_A)).toMatchObject({ receipts: '1', events: '1' });
  });

  it('keeps colliding event IDs in two tenants separate', async () => {
    const rawBody = body();

    expect((await post(CONNECTION_A, rawBody)).status).toBe(202);
    expect((await post(CONNECTION_B, rawBody)).status).toBe(202);
    await drainWorker([]);

    expect(await countFor(WORKSPACE_A)).toMatchObject({ receipts: '1', events: '1' });
    expect(await countFor(WORKSPACE_B)).toMatchObject({ receipts: '1', events: '1' });
  });

  it('ignores tenant hints in the request and routes by connection', async () => {
    const rawBody = body({ workspaceId: WORKSPACE_B });
    const response = await fetch(
      `${ingress.baseUrl}/ingress/v1/connections/${CONNECTION_A}/webhook?workspaceId=${WORKSPACE_B}`,
      {
        method: 'POST',
        headers: { ...signTestChannelPayload(SECRET, rawBody), 'x-workspace-id': WORKSPACE_B },
        body: rawBody,
      },
    );

    expect(response.status).toBe(202);
    expect(await countFor(WORKSPACE_A)).toMatchObject({ receipts: '1' });
    expect(await countFor(WORKSPACE_B)).toMatchObject({ receipts: '0' });
  });

  it('rejects forged and replayed-stale requests without storing anything', async () => {
    const rawBody = body();
    const forged = await post(CONNECTION_A, rawBody, signTestChannelPayload('attacker', rawBody));
    const stale = await post(
      CONNECTION_A,
      rawBody,
      signTestChannelPayload(SECRET, rawBody, new Date(Date.now() - 3_600_000)),
    );

    expect(forged.status).toBe(401);
    expect(forged.headers.get('content-type')).toBe('application/problem+json');
    expect(await forged.json()).toMatchObject({ code: 'WEBHOOK_REJECTED' });
    expect(stale.status).toBe(401);
    expect(await countFor(WORKSPACE_A)).toMatchObject({ receipts: '0' });
  });

  it('returns 404 for unknown connections and 413 for oversized bodies', async () => {
    const unknown = await post('cccccccc-0000-4000-8000-000000000000', body());
    const oversized = await post(CONNECTION_A, Buffer.alloc(65 * 1024, 'a'));

    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toMatchObject({ code: 'CONNECTION_NOT_FOUND' });
    expect(oversized.status).toBe(413);
  });

  it('asks the provider to retry later while intake is paused', async () => {
    await withTenantTransaction(pool, WORKSPACE_A, (client) =>
      client.query("UPDATE cta.channel_connection SET state = 'paused'"),
    );

    const response = await post(CONNECTION_A, body());

    expect(response.status).toBe(503);
    expect(response.headers.get('retry-after')).toBe('300');
    expect(await countFor(WORKSPACE_A)).toMatchObject({ receipts: '0' });
  });

  it('echoes a safe correlation ID and replaces an unsafe one', async () => {
    const rawBody = body();
    const safe = await post(CONNECTION_A, rawBody, {
      ...signTestChannelPayload(SECRET, rawBody),
      'x-correlation-id': 'provider-req-123',
    });
    const unsafe = await post(CONNECTION_A, rawBody, {
      ...signTestChannelPayload(SECRET, rawBody),
      'x-correlation-id': 'bad id with spaces',
    });

    expect(safe.headers.get('x-correlation-id')).toBe('provider-req-123');
    expect(unsafe.headers.get('x-correlation-id')).toMatch(/^[0-9a-f-]{36}$/);
  });
});
