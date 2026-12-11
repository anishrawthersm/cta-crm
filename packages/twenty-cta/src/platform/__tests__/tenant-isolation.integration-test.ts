import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createEventEnvelope } from '../../contracts/event-envelope.js';
import {
  createTestPool,
  resetTestDatabase,
  TEST_DATABASE_URL,
  WORKSPACE_A,
  WORKSPACE_B,
} from '../../testing/test-database.js';
import { createChannelConnection, resolveIngressConnection } from '../connections/connection-store.js';
import { withRoutingTransaction, withTenantTransaction } from '../database/tenant-transaction.js';
import { persistInboundReceipt } from '../inbound/receipt-store.js';
import { insertOutboxEvents } from '../outbox/outbox-store.js';

const pool = createTestPool();
const CONNECTION_A = 'aaaaaaaa-0000-4000-8000-000000000001';
const CONNECTION_B = 'bbbbbbbb-0000-4000-8000-000000000001';

const receiptFor = (workspaceId: string, connectionId: string) => ({
  workspaceId,
  connectionId,
  // Same provider event ID in both tenants: spec AC-01 colliding external IDs.
  dedupeKey: 'event:evt-collide',
  dedupeBasis: 'provider_event_id' as const,
  providerEventType: 'message.received',
  providerTime: undefined,
  receivedAt: new Date(),
  contentType: 'application/json',
  rawBody: Buffer.from(`{"tenant":"${workspaceId}"}`),
});

const countRows = (workspaceId: string, table: string) =>
  withTenantTransaction(pool, workspaceId, async (client) => {
    const { rows } = await client.query<{ count: string }>(
      `SELECT count(*) FROM cta.${table}`,
    );

    return Number(rows[0]?.count);
  });

describe('two-workspace isolation (AC-01, CTA tables)', () => {
  beforeAll(async () => {
    await resetTestDatabase(pool);
    await createChannelConnection(pool, {
      id: CONNECTION_A,
      workspaceId: WORKSPACE_A,
      adapterKey: 'test-channel',
      displayName: 'A inbox',
      state: 'connected',
    });
    await createChannelConnection(pool, {
      id: CONNECTION_B,
      workspaceId: WORKSPACE_B,
      adapterKey: 'test-channel',
      displayName: 'B inbox',
      state: 'connected',
    });
  });
  afterAll(() => pool.end());

  it('accepts the same provider event ID in each tenant as separate receipts', async () => {
    const receiptA = await persistInboundReceipt(pool, receiptFor(WORKSPACE_A, CONNECTION_A));
    const receiptB = await persistInboundReceipt(pool, receiptFor(WORKSPACE_B, CONNECTION_B));

    expect(receiptA.outcome).toBe('accepted');
    expect(receiptB.outcome).toBe('accepted');
    expect(receiptA.receiptId).not.toBe(receiptB.receiptId);
  });

  it('shows each tenant only its own rows', async () => {
    for (const table of ['channel_connection', 'inbound_receipt']) {
      expect(await countRows(WORKSPACE_A, table)).toBe(1);
      expect(await countRows(WORKSPACE_B, table)).toBe(1);
    }

    const payloads = await withTenantTransaction(pool, WORKSPACE_A, async (client) => {
      const { rows } = await client.query<{ payload: Buffer }>(
        'SELECT payload FROM cta.inbound_receipt',
      );

      return rows.map((row) => row.payload.toString());
    });

    expect(payloads).toEqual([`{"tenant":"${WORKSPACE_A}"}`]);
  });

  it('cannot read another tenant row by guessing its ID', async () => {
    const visible = await withTenantTransaction(pool, WORKSPACE_A, async (client) => {
      const { rows } = await client.query('SELECT id FROM cta.channel_connection WHERE id = $1', [
        CONNECTION_B,
      ]);

      return rows.length;
    });

    expect(visible).toBe(0);
  });

  it('cannot update or write rows into another tenant', async () => {
    const updated = await withTenantTransaction(pool, WORKSPACE_A, async (client) => {
      const { rowCount } = await client.query(
        "UPDATE cta.channel_connection SET display_name = 'hijacked' WHERE id = $1",
        [CONNECTION_B],
      );

      return rowCount;
    });

    expect(updated).toBe(0);
    await expect(
      withTenantTransaction(pool, WORKSPACE_A, (client) =>
        client.query(
          "INSERT INTO cta.channel_connection (workspace_id, adapter_key, display_name) VALUES ($1, 'test-channel', 'x')",
          [WORKSPACE_B],
        ),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it('rejects a tenant-A receipt that points at a tenant-B connection', async () => {
    await expect(
      persistInboundReceipt(pool, { ...receiptFor(WORKSPACE_A, CONNECTION_B), dedupeKey: 'x' }),
    ).rejects.toThrow(/foreign key/);
  });

  it('rejects an outbox event whose envelope names another tenant', async () => {
    const envelope = createEventEnvelope({
      id: '0b3c5d7e-1111-4222-8333-444455556666',
      source: '/cta/test',
      type: 'comm.message.received',
      time: new Date().toISOString(),
      tenantid: WORKSPACE_B,
      correlationid: 'c',
      data: {},
    });

    await expect(
      withTenantTransaction(pool, WORKSPACE_A, (client) => insertOutboxEvents(client, [envelope])),
    ).rejects.toThrow(/row-level security/);
  });

  it('returns no tenant rows at all without a tenant context', async () => {
    const counts = await withRoutingTransaction(pool, async (client) => {
      const { rows } = await client.query<{ connections: string; receipts: string }>(
        `SELECT (SELECT count(*) FROM cta.channel_connection) AS connections,
                (SELECT count(*) FROM cta.inbound_receipt) AS receipts`,
      );

      return rows[0];
    });

    expect(counts).toEqual({ connections: '0', receipts: '0' });
  });

  it('routes a webhook to its owning tenant from the connection ID alone', async () => {
    expect(await resolveIngressConnection(pool, CONNECTION_B)).toMatchObject({
      workspaceId: WORKSPACE_B,
      adapterKey: 'test-channel',
    });
  });

  it('gives a cta_app-only service login tenant rows only inside a tenant context', async () => {
    await pool.query(
      `DO $$ BEGIN
         IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'cta_service_test') THEN
           CREATE ROLE cta_service_test LOGIN PASSWORD 'cta_service_test';
         END IF;
       END $$`,
    );
    await pool.query('GRANT cta_app TO cta_service_test');

    const serviceUrl = new URL(TEST_DATABASE_URL);
    serviceUrl.username = 'cta_service_test';
    serviceUrl.password = 'cta_service_test';
    const servicePool = new pg.Pool({ connectionString: serviceUrl.toString(), max: 1 });

    try {
      const visible = await withTenantTransaction(servicePool, WORKSPACE_B, async (client) => {
        const { rows } = await client.query('SELECT id FROM cta.channel_connection');

        return rows.length;
      });

      expect(visible).toBe(1);
      await expect(
        withRoutingTransaction(servicePool, (client) => client.query('SET LOCAL ROLE cta_router')),
      ).rejects.toThrow(/permission denied/);
      const { rows } = await servicePool.query<{ count: string }>(
        'SELECT count(*) FROM cta.inbound_receipt',
      );

      expect(rows[0]?.count).toBe('0');
    } finally {
      await servicePool.end();
    }
  });
});
