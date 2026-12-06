import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { createEventEnvelope, type EventEnvelope } from '../../../contracts/event-envelope.js';
import { createSilentLogger } from '../../../testing/silent-logger.js';
import {
  createTestPool,
  resetTestDatabase,
  WORKSPACE_A,
  WORKSPACE_B,
} from '../../../testing/test-database.js';
import { listWorkspacesWithPendingWork } from '../../connections/connection-store.js';
import { withTenantTransaction } from '../../database/tenant-transaction.js';
import { relayOutbox, type EventPublisher } from '../outbox-relay.js';
import { insertOutboxEvents } from '../outbox-store.js';

const pool = createTestPool();
const logger = createSilentLogger();

const envelopeFor = (workspaceId: string, id: string): EventEnvelope =>
  createEventEnvelope({
    id,
    source: '/cta/test',
    type: 'comm.message.received',
    time: '2026-12-06T09:00:00.000Z',
    tenantid: workspaceId,
    correlationid: 'corr',
    data: { n: id },
  });

const collectingPublisher = (published: EventEnvelope[]): EventPublisher => ({
  publish: async (envelope) => {
    published.push(envelope);
  },
});

describe('outbox relay', () => {
  beforeEach(() => resetTestDatabase(pool));
  afterAll(() => pool.end());

  it('publishes pending events once and only for the tenant being relayed', async () => {
    await withTenantTransaction(pool, WORKSPACE_A, (client) =>
      insertOutboxEvents(client, [envelopeFor(WORKSPACE_A, '00000000-0000-4000-8000-00000000000a')]),
    );
    await withTenantTransaction(pool, WORKSPACE_B, (client) =>
      insertOutboxEvents(client, [envelopeFor(WORKSPACE_B, '00000000-0000-4000-8000-00000000000b')]),
    );

    expect((await listWorkspacesWithPendingWork(pool)).sort()).toEqual([WORKSPACE_A, WORKSPACE_B]);

    const published: EventEnvelope[] = [];
    const first = await relayOutbox({
      pool,
      workspaceId: WORKSPACE_A,
      publisher: collectingPublisher(published),
      logger,
    });
    const second = await relayOutbox({
      pool,
      workspaceId: WORKSPACE_A,
      publisher: collectingPublisher(published),
      logger,
    });

    expect(first).toEqual({ published: 1, failed: 0 });
    expect(second).toEqual({ published: 0, failed: 0 });
    expect(published.map((envelope) => envelope.tenantid)).toEqual([WORKSPACE_A]);
    expect(await listWorkspacesWithPendingWork(pool)).toEqual([WORKSPACE_B]);
  });

  it('keeps a failed event pending with backoff and the error recorded', async () => {
    await withTenantTransaction(pool, WORKSPACE_A, (client) =>
      insertOutboxEvents(client, [envelopeFor(WORKSPACE_A, '00000000-0000-4000-8000-00000000000c')]),
    );

    const result = await relayOutbox({
      pool,
      workspaceId: WORKSPACE_A,
      publisher: {
        publish: async () => {
          throw new Error('queue unavailable');
        },
      },
      logger,
    });
    const row = await withTenantTransaction(pool, WORKSPACE_A, async (client) => {
      const { rows } = await client.query<{
        published_at: Date | null;
        attempts: number;
        last_error: string;
        delayed: boolean;
      }>(
        'SELECT published_at, attempts, last_error, available_at > now() AS delayed FROM cta.outbox_event',
      );

      return rows[0];
    });

    expect(result).toEqual({ published: 0, failed: 1 });
    expect(row).toEqual({
      published_at: null,
      attempts: 1,
      last_error: 'queue unavailable',
      delayed: true,
    });
  });

  it('publishes events from one transaction in the order they were written', async () => {
    const ids = ['ffffffff-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002', '88888888-0000-4000-8000-000000000003'];
    await withTenantTransaction(pool, WORKSPACE_A, (client) => insertOutboxEvents(client, ids.map((id) => envelopeFor(WORKSPACE_A, id))));

    const published: EventEnvelope[] = [];
    await relayOutbox({ pool, workspaceId: WORKSPACE_A, publisher: collectingPublisher(published), logger });

    expect(published.map((envelope) => envelope.id)).toEqual(ids);
  });

  it('ignores a second insert of the same event ID', async () => {
    const envelope = envelopeFor(WORKSPACE_A, '00000000-0000-4000-8000-00000000000d');
    const inserted = await withTenantTransaction(pool, WORKSPACE_A, async (client) =>
      (await insertOutboxEvents(client, [envelope])) + (await insertOutboxEvents(client, [envelope])),
    );

    expect(inserted).toBe(1);
  });
});
