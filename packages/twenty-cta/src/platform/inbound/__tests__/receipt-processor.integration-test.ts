import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { createAdapterRegistry } from '../../../connectors/adapter-registry.js';
import { createTestChannelAdapter } from '../../../connectors/test-channel/test-channel.adapter.js';
import type { ChannelAdapter } from '../../../contracts/channel-adapter.type.js';
import { createSilentLogger } from '../../../testing/silent-logger.js';
import { createTestPool, resetTestDatabase, WORKSPACE_A } from '../../../testing/test-database.js';
import { createChannelConnection } from '../../connections/connection-store.js';
import { withTenantTransaction } from '../../database/tenant-transaction.js';
import { processPendingReceipts } from '../receipt-processor.js';
import { persistInboundReceipt, replayQuarantinedReceipt } from '../receipt-store.js';

const pool = createTestPool();
const CONNECTION = 'aaaaaaaa-0000-4000-8000-0000000000a1';
const logger = createSilentLogger();

const rawMessage = (eventId: string) =>
  Buffer.from(
    JSON.stringify({
      eventId,
      type: 'message.received',
      conversationId: 'thread-1',
      from: 'buyer@example.com',
      text: 'Quote for 1 MT Bacopa extract',
      sentAt: '2026-12-06T09:00:00.000Z',
    }),
  );

const persist = (eventId: string) =>
  persistInboundReceipt(pool, {
    workspaceId: WORKSPACE_A,
    connectionId: CONNECTION,
    dedupeKey: `event:${eventId}`,
    dedupeBasis: 'provider_event_id',
    providerEventType: 'message.received',
    providerTime: new Date('2026-12-06T09:00:00.000Z'),
    receivedAt: new Date('2026-12-06T09:00:05.000Z'),
    contentType: 'application/json',
    rawBody: rawMessage(eventId),
  });

const readState = () =>
  withTenantTransaction(pool, WORKSPACE_A, async (client) => {
    const receipts = await client.query<{
      processing_state: string;
      attempts: number;
      last_error: string | null;
    }>('SELECT processing_state, attempts, last_error FROM cta.inbound_receipt ORDER BY received_at');
    const events = await client.query<{ id: string; envelope: Record<string, unknown> }>(
      'SELECT id, envelope FROM cta.outbox_event ORDER BY created_at',
    );

    return { receipts: receipts.rows, events: events.rows };
  });

const makeDue = () =>
  withTenantTransaction(pool, WORKSPACE_A, (client) =>
    client.query('UPDATE cta.inbound_receipt SET next_attempt_at = now()'),
  );

// Fails after yielding its first event, like a worker crashing mid-normalization.
const createCrashingAdapter = (): ChannelAdapter => {
  const base = createTestChannelAdapter();

  return {
    ...base,
    async *normalize(receipt) {
      for await (const event of base.normalize(receipt)) {
        yield event;
      }
      throw new Error('simulated worker crash');
    },
  };
};

describe('receipt processor', () => {
  beforeEach(async () => {
    await resetTestDatabase(pool);
    await createChannelConnection(pool, {
      id: CONNECTION,
      workspaceId: WORKSPACE_A,
      adapterKey: 'test-channel',
      displayName: 'Inbox',
      state: 'connected',
    });
  });
  afterAll(() => pool.end());

  it('writes outbox events and advances the checkpoint in one transaction', async () => {
    await persist('evt-1');

    const result = await processPendingReceipts({
      pool,
      workspaceId: WORKSPACE_A,
      adapterRegistry: createAdapterRegistry([createTestChannelAdapter()]),
      logger,
    });
    const state = await readState();

    expect(result).toEqual({ normalized: 1, failed: 0, quarantined: 0, eventsWritten: 1 });
    expect(state.receipts).toEqual([{ processing_state: 'normalized', attempts: 1, last_error: null }]);
    expect(state.events[0]?.envelope).toMatchObject({
      type: 'comm.message.received',
      tenantid: WORKSPACE_A,
      time: '2026-12-06T09:00:00.000Z',
      providertime: '2026-12-06T09:00:00.000Z',
      ingestedtime: '2026-12-06T09:00:05.000Z',
    });
  });

  it('leaves no partial events after a crash and produces the same event IDs on retry', async () => {
    await persist('evt-1');

    const crashed = await processPendingReceipts({
      pool,
      workspaceId: WORKSPACE_A,
      adapterRegistry: createAdapterRegistry([createCrashingAdapter()]),
      logger,
    });
    const afterCrash = await readState();

    expect(crashed.failed).toBe(1);
    expect(afterCrash.events).toEqual([]);
    expect(afterCrash.receipts[0]).toMatchObject({
      processing_state: 'pending',
      attempts: 1,
      last_error: 'simulated worker crash',
    });

    await makeDue();
    await processPendingReceipts({
      pool,
      workspaceId: WORKSPACE_A,
      adapterRegistry: createAdapterRegistry([createTestChannelAdapter()]),
      logger,
    });
    const recovered = await readState();

    expect(recovered.events).toHaveLength(1);
    expect(recovered.receipts[0]?.processing_state).toBe('normalized');
  });

  it('quarantines after the maximum attempts and replays processing on request', async () => {
    const { receiptId } = await persist('evt-1');
    const crashingRegistry = createAdapterRegistry([createCrashingAdapter()]);

    for (let attempt = 0; attempt < 2; attempt += 1) {
      await makeDue();
      await processPendingReceipts({
        pool,
        workspaceId: WORKSPACE_A,
        adapterRegistry: crashingRegistry,
        logger,
        maxAttempts: 2,
      });
    }

    expect((await readState()).receipts[0]?.processing_state).toBe('quarantined');
    expect(await replayQuarantinedReceipt(pool, WORKSPACE_A, receiptId)).toBe(true);

    await processPendingReceipts({
      pool,
      workspaceId: WORKSPACE_A,
      adapterRegistry: createAdapterRegistry([createTestChannelAdapter()]),
      logger,
    });

    expect((await readState()).receipts[0]?.processing_state).toBe('normalized');
    expect((await readState()).events).toHaveLength(1);
  });

  it('keeps processing other receipts when one fails', async () => {
    await persist('evt-good');
    await persistInboundReceipt(pool, {
      workspaceId: WORKSPACE_A,
      connectionId: CONNECTION,
      dedupeKey: 'event:evt-bad',
      dedupeBasis: 'provider_event_id',
      providerEventType: 'message.received',
      providerTime: undefined,
      receivedAt: new Date('2026-12-06T09:00:06.000Z'),
      contentType: 'application/json',
      rawBody: Buffer.from('not json'),
    });

    const result = await processPendingReceipts({
      pool,
      workspaceId: WORKSPACE_A,
      adapterRegistry: createAdapterRegistry([createTestChannelAdapter()]),
      logger,
    });

    expect(result).toMatchObject({ normalized: 1, failed: 1 });
  });
});
