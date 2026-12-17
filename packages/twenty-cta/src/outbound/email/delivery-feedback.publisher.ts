import type { Pool } from 'pg';

import { addSuppressionInTransaction, GLOBAL_SCOPE, type SuppressionReason } from '../../domain/suppression/suppression-store.js';
import { withTenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Logger } from '../../platform/logging/logger.js';
import type { EventPublisher } from '../../platform/outbox/outbox-relay.js';
import { transitionAttempt } from './email-dispatch.service.js';

// Late events fill gaps but never regress stronger evidence (spec §5.2).
const EVIDENCE_RANK: Record<string, number> = {
  provider_accepted: 1, needs_reconciliation: 1, acceptance_unknown: 1, sent: 2, delayed: 2, delivered: 3, bounced: 4, rejected: 4, failed: 4, complained: 5,
};
const ATTEMPT_STATE: Record<string, string> = { sent: 'sent', delivered: 'delivered', bounced: 'bounced', rejected: 'failed', failed: 'failed', complained: 'complained' };

// Applies provider feedback before downstream delivery: suppressions first, then the attempt state.
// Errors throw so the relay retries; a lost hard bounce would let the next send go out.
export const createDeliveryFeedbackPublisher = (inner: EventPublisher, pool: Pool, logger: Logger): EventPublisher => ({
  publish: async (envelope) => {
    const data = envelope.data;

    if (envelope.type === 'comm.delivery.changed' && data.direction === 'outbound' && typeof data.provider === 'string') {
      await withTenantTransaction(pool, envelope.tenantid, async (client) => {
        for (const entry of Array.isArray(data.suppress) ? (data.suppress as { email: string; reason: SuppressionReason }[]) : []) {
          await addSuppressionInTransaction(client, envelope.tenantid, { email: entry.email, scope: GLOBAL_SCOPE, reason: entry.reason, source: `${data.provider}_feedback`, evidence: { eventId: envelope.id, providerMessageId: data.providerMessageId ?? null } });
        }

        const nextState = ATTEMPT_STATE[String(data.status)];
        if (typeof data.providerMessageId !== 'string' || nextState === undefined) return;

        const { rows } = await client.query<{ id: string; logical_send_id: string; state: string }>(
          'SELECT id, logical_send_id, state FROM cta.delivery_attempt WHERE provider_message_id = $1 FOR UPDATE',
          [data.providerMessageId],
        );
        const attempt = rows[0];
        if (attempt === undefined) {
          logger.warn('Delivery feedback for an unknown message', { eventId: envelope.id });
          return;
        }
        if ((EVIDENCE_RANK[String(data.status)] ?? 0) > (EVIDENCE_RANK[attempt.state] ?? 0)) {
          await transitionAttempt(client, envelope.tenantid, attempt, nextState, { providerCode: String(data.providerEventType ?? data.status), source: `${data.provider}_feedback` });
        }
      });
    }
    await inner.publish(envelope);
  },
});
