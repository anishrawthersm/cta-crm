import type { Pool } from 'pg';

import type { Logger } from '../../platform/logging/logger.js';
import type { EventPublisher } from '../../platform/outbox/outbox-relay.js';
import { recordConsentEvent } from './consent-ledger.js';

// Consent is written to the ledger before anything downstream sees the event; a failure throws
// so the relay retries rather than losing an opt-out.
export const createConsentRecordingPublisher = (inner: EventPublisher, pool: Pool, logger: Logger): EventPublisher => ({
  publish: async (envelope) => {
    if (envelope.type === 'comm.consent.changed') {
      const outcome = await recordConsentEvent(pool, envelope);
      if (outcome === 'ignored') {
        logger.warn('Consent event without a usable contact point', { eventId: envelope.id });
      }
    }
    await inner.publish(envelope);
  },
});
