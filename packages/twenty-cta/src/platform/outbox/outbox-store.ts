import type { PoolClient } from 'pg';

import type { EventEnvelope } from '../../contracts/event-envelope.js';

// Must run inside the caller's tenant transaction so domain writes and events commit together.
// clock_timestamp() (not now()) keeps events from one transaction in insertion order for the relay.
export const insertOutboxEvents = async (
  client: PoolClient,
  envelopes: EventEnvelope[],
  sourceReceiptId?: string,
): Promise<number> => {
  let inserted = 0;

  for (const envelope of envelopes) {
    const { rowCount } = await client.query(
      `INSERT INTO cta.outbox_event (id, workspace_id, event_type, envelope, source_receipt_id, created_at)
       VALUES ($1, $2, $3, $4, $5, clock_timestamp())
       ON CONFLICT (id) DO NOTHING`,
      [envelope.id, envelope.tenantid, envelope.type, envelope, sourceReceiptId ?? null],
    );
    inserted += rowCount ?? 0;
  }

  return inserted;
};
