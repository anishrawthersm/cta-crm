import type { PoolClient } from 'pg';

import type { EventEnvelope } from '../../contracts/event-envelope.js';

// Must run inside the caller's tenant transaction so domain writes and events commit together.
export const insertOutboxEvents = async (
  client: PoolClient,
  envelopes: EventEnvelope[],
  sourceReceiptId?: string,
): Promise<number> => {
  let inserted = 0;

  for (const envelope of envelopes) {
    const { rowCount } = await client.query(
      `INSERT INTO cta.outbox_event (id, workspace_id, event_type, envelope, source_receipt_id)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (id) DO NOTHING`,
      [envelope.id, envelope.tenantid, envelope.type, envelope, sourceReceiptId ?? null],
    );
    inserted += rowCount ?? 0;
  }

  return inserted;
};
