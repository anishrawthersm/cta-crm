import type { Pool } from 'pg';

import { parseEventEnvelope, type EventEnvelope } from '../../contracts/event-envelope.js';
import { withTenantTransaction } from '../database/tenant-transaction.js';
import type { Logger } from '../logging/logger.js';

// Delivery is at least once: consumers dedupe by envelope id.
export type EventPublisher = {
  publish(envelope: EventEnvelope): Promise<void>;
};

export type RelayOutboxOptions = {
  pool: Pool;
  workspaceId: string;
  publisher: EventPublisher;
  logger: Logger;
  batchSize?: number;
};

export type RelayOutboxResult = { published: number; failed: number };

const retryDelaySeconds = (attempts: number): number =>
  Math.min(2 ** attempts, 600);

export const relayOutbox = ({
  pool,
  workspaceId,
  publisher,
  logger,
  batchSize = 100,
}: RelayOutboxOptions): Promise<RelayOutboxResult> =>
  withTenantTransaction(pool, workspaceId, async (client) => {
    const result: RelayOutboxResult = { published: 0, failed: 0 };
    const { rows } = await client.query<{
      id: string;
      envelope: unknown;
      attempts: number;
    }>(
      `SELECT id, envelope, attempts FROM cta.outbox_event
       WHERE published_at IS NULL AND available_at <= now()
       ORDER BY created_at, id
       LIMIT $1
       FOR UPDATE SKIP LOCKED`,
      [batchSize],
    );

    for (const row of rows) {
      try {
        await publisher.publish(parseEventEnvelope(row.envelope));
        await client.query(
          'UPDATE cta.outbox_event SET published_at = now(), attempts = attempts + 1 WHERE id = $1',
          [row.id],
        );
        result.published += 1;
      } catch (error) {
        const attempts = row.attempts + 1;
        const errorMessage = error instanceof Error ? error.message : String(error);

        await client.query(
          `UPDATE cta.outbox_event
             SET attempts = $2, last_error = $3,
                 available_at = now() + make_interval(secs => $4)
           WHERE id = $1`,
          [row.id, attempts, errorMessage.slice(0, 2000), retryDelaySeconds(attempts)],
        );
        logger.warn('Outbox publish failed', {
          workspaceId,
          eventId: row.id,
          attempts,
          error: errorMessage,
        });
        result.failed += 1;
      }
    }

    return result;
  });

export const createLogEventPublisher = (logger: Logger): EventPublisher => ({
  publish: async (envelope) => {
    logger.info('Event published', {
      eventId: envelope.id,
      eventType: envelope.type,
      workspaceId: envelope.tenantid,
    });
  },
});
