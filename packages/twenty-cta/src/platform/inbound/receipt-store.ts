import { createHash } from 'node:crypto';

import type { Pool } from 'pg';

import { processPayloadCipher, type PayloadCipher } from '../crypto/payload-cipher.js';
import { withTenantTransaction } from '../database/tenant-transaction.js';

export type PersistReceiptInput = {
  workspaceId: string;
  connectionId: string;
  dedupeKey: string;
  dedupeBasis: 'provider_event_id' | 'semantic';
  providerEventType: string;
  providerTime: Date | undefined;
  receivedAt: Date;
  contentType: string | undefined;
  rawBody: Buffer;
};

export const receiptAssociatedData = (workspaceId: string, connectionId: string, dedupeKey: string) =>
  `receipt:${workspaceId}:${connectionId}:${dedupeKey}`;

export type PersistReceiptResult = {
  receiptId: string;
  outcome: 'accepted' | 'duplicate';
};

// Dedupe is scoped to tenant + connection, so colliding provider IDs across tenants stay distinct.
export const persistInboundReceipt = (
  pool: Pool,
  input: PersistReceiptInput,
  cipher: PayloadCipher | undefined = processPayloadCipher(),
): Promise<PersistReceiptResult> =>
  withTenantTransaction(pool, input.workspaceId, async (client) => {
    const payload = cipher === undefined
      ? input.rawBody
      : cipher.encrypt(input.rawBody, receiptAssociatedData(input.workspaceId, input.connectionId, input.dedupeKey));
    const { rows } = await client.query<{ id: string; inserted: boolean }>(
      `INSERT INTO cta.inbound_receipt
         (workspace_id, connection_id, dedupe_key, dedupe_basis, provider_event_type,
          provider_time, received_at, content_type, payload, payload_sha256, payload_key_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (workspace_id, connection_id, dedupe_key) DO UPDATE
         SET duplicate_count = cta.inbound_receipt.duplicate_count + 1,
             last_duplicate_at = now()
       RETURNING id, (xmax = 0) AS inserted`,
      [
        input.workspaceId,
        input.connectionId,
        input.dedupeKey,
        input.dedupeBasis,
        input.providerEventType,
        input.providerTime ?? null,
        input.receivedAt,
        input.contentType ?? null,
        payload,
        createHash('sha256').update(payload).digest('hex'),
        cipher?.activeKeyId ?? null,
      ],
    );
    const row = rows[0] as { id: string; inserted: boolean };

    return { receiptId: row.id, outcome: row.inserted ? 'accepted' : 'duplicate' };
  });

// Re-runs normalization only. Replaying an external send is a separate authorized action (spec §5.1).
export const replayQuarantinedReceipt = (
  pool: Pool,
  workspaceId: string,
  receiptId: string,
): Promise<boolean> =>
  withTenantTransaction(pool, workspaceId, async (client) => {
    const { rowCount } = await client.query(
      `UPDATE cta.inbound_receipt
         SET processing_state = 'pending', attempts = 0, last_error = NULL,
             next_attempt_at = now()
       WHERE id = $1 AND processing_state = 'quarantined'`,
      [receiptId],
    );

    return rowCount === 1;
  });
