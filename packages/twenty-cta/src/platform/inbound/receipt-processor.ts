import type { Pool, PoolClient } from 'pg';
import { v5 as uuidV5 } from 'uuid';

import type { CanonicalEvent, ConnectionRef } from '../../contracts/channel-adapter.type.js';
import { createEventEnvelope, type EventEnvelope } from '../../contracts/event-envelope.js';
import type { AdapterRegistry } from '../../connectors/adapter-registry.js';
import { processPayloadCipher, type PayloadCipher } from '../crypto/payload-cipher.js';
import { withTenantTransaction } from '../database/tenant-transaction.js';
import type { Logger } from '../logging/logger.js';
import { insertOutboxEvents } from '../outbox/outbox-store.js';
import { receiptAssociatedData } from './receipt-store.js';

// Namespace for deterministic event IDs: re-normalizing a receipt yields the same IDs.
const RECEIPT_EVENT_NAMESPACE = '0d6f1f8e-4c39-4f0a-9a52-1f3c2b7d9e10';

export const DEFAULT_MAX_RECEIPT_ATTEMPTS = 5;

type PendingReceiptRow = {
  id: string;
  connection_id: string;
  adapter_key: string;
  settings: Record<string, unknown>;
  payload: Buffer;
  payload_key_id: string | null;
  dedupe_key: string;
  received_at: Date;
  provider_time: Date | null;
  attempts: number;
};

export type ProcessReceiptsOptions = {
  pool: Pool;
  workspaceId: string;
  adapterRegistry: AdapterRegistry;
  logger: Logger;
  batchSize?: number;
  maxAttempts?: number;
  cipher?: PayloadCipher | undefined;
};

export type ProcessReceiptsResult = {
  normalized: number;
  failed: number;
  quarantined: number;
  eventsWritten: number;
};

const retryDelaySeconds = (attempts: number): number =>
  Math.min(2 ** attempts * 5, 3600);

const toEnvelope = (
  event: CanonicalEvent,
  index: number,
  receipt: PendingReceiptRow,
  connection: ConnectionRef,
): EventEnvelope =>
  createEventEnvelope({
    id: uuidV5(`${receipt.id}:${index}`, RECEIPT_EVENT_NAMESPACE),
    source: `/cta/connectors/${connection.adapterKey}/${connection.connectionId}`,
    type: event.type,
    time: event.occurredAt.toISOString(),
    subject: event.subject,
    tenantid: connection.workspaceId,
    correlationid: receipt.id,
    causationid: `receipt:${receipt.id}`,
    ...(event.providerTime === undefined
      ? {}
      : { providertime: event.providerTime.toISOString() }),
    ingestedtime: receipt.received_at.toISOString(),
    data: event.data,
  });

const openPayload = (receipt: PendingReceiptRow, workspaceId: string, cipher: PayloadCipher | undefined): Buffer => {
  if (receipt.payload_key_id === null) {
    return receipt.payload;
  }
  if (cipher === undefined) {
    throw new Error('Receipt is encrypted but no payload key is configured');
  }

  return cipher.decrypt(receipt.payload, receipt.payload_key_id, receiptAssociatedData(workspaceId, receipt.connection_id, receipt.dedupe_key));
};

const normalizeReceipt = async (
  client: PoolClient,
  receipt: PendingReceiptRow,
  workspaceId: string,
  adapterRegistry: AdapterRegistry,
  cipher: PayloadCipher | undefined,
): Promise<number> => {
  const adapter = adapterRegistry.get(receipt.adapter_key);
  const connection: ConnectionRef = {
    connectionId: receipt.connection_id,
    workspaceId,
    adapterKey: receipt.adapter_key,
  };
  const envelopes: EventEnvelope[] = [];
  let index = 0;

  for await (const event of adapter.normalize({
    receiptId: receipt.id,
    connection,
    rawBody: openPayload(receipt, workspaceId, cipher),
    receivedAt: receipt.received_at,
    providerTime: receipt.provider_time ?? undefined,
    settings: receipt.settings,
  })) {
    envelopes.push(toEnvelope(event, index, receipt, connection));
    index += 1;
  }

  const eventsWritten = await insertOutboxEvents(client, envelopes, receipt.id);

  // The checkpoint moves only in the same transaction as the outbox writes (spec §5.1).
  await client.query(
    `UPDATE cta.inbound_receipt
       SET processing_state = 'normalized', normalized_at = now(),
           attempts = attempts + 1, last_error = NULL
     WHERE id = $1`,
    [receipt.id],
  );

  return eventsWritten;
};

export const processPendingReceipts = ({
  pool,
  workspaceId,
  adapterRegistry,
  logger,
  batchSize = 50,
  maxAttempts = DEFAULT_MAX_RECEIPT_ATTEMPTS,
  cipher = processPayloadCipher(),
}: ProcessReceiptsOptions): Promise<ProcessReceiptsResult> =>
  withTenantTransaction(pool, workspaceId, async (client) => {
    const result: ProcessReceiptsResult = {
      normalized: 0,
      failed: 0,
      quarantined: 0,
      eventsWritten: 0,
    };
    const { rows } = await client.query<PendingReceiptRow>(
      `SELECT r.id, r.connection_id, c.adapter_key, c.settings, r.payload, r.payload_key_id, r.dedupe_key, r.received_at,
              r.provider_time, r.attempts
       FROM cta.inbound_receipt r
       JOIN cta.channel_connection c
         ON c.workspace_id = r.workspace_id AND c.id = r.connection_id
       WHERE r.processing_state = 'pending' AND r.next_attempt_at <= now()
       ORDER BY r.received_at
       LIMIT $1
       FOR UPDATE OF r SKIP LOCKED`,
      [batchSize],
    );

    for (const receipt of rows) {
      await client.query('SAVEPOINT receipt');
      try {
        result.eventsWritten += await normalizeReceipt(
          client,
          receipt,
          workspaceId,
          adapterRegistry,
          cipher,
        );
        await client.query('RELEASE SAVEPOINT receipt');
        result.normalized += 1;
      } catch (error) {
        await client.query('ROLLBACK TO SAVEPOINT receipt');
        const attempts = receipt.attempts + 1;
        const quarantine = attempts >= maxAttempts;
        const errorMessage = error instanceof Error ? error.message : String(error);

        await client.query(
          `UPDATE cta.inbound_receipt
             SET attempts = $2, last_error = $3,
                 processing_state = CASE WHEN $4 THEN 'quarantined' ELSE 'pending' END,
                 next_attempt_at = now() + make_interval(secs => $5)
           WHERE id = $1`,
          [receipt.id, attempts, errorMessage.slice(0, 2000), quarantine, retryDelaySeconds(attempts)],
        );
        logger.warn('Receipt normalization failed', {
          workspaceId,
          receiptId: receipt.id,
          attempts,
          quarantined: quarantine,
          error: errorMessage,
        });
        if (quarantine) {
          result.quarantined += 1;
        } else {
          result.failed += 1;
        }
      }
    }

    return result;
  });
