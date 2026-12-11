import type { EventEnvelope } from '../../contracts/event-envelope.js';
import type { EventPublisher } from './outbox-relay.js';

export type TwentyAppRoutePublisherOptions = {
  apiUrl: string;
  apiKey: string;
  routePath: string;
  accepts: (envelope: EventEnvelope) => boolean;
  fetchImplementation?: typeof fetch;
};

// Delivers matching events to a CTA app logic-function route (e.g. /s/enquiries/ingest).
// A non-2xx answer throws so the outbox relay retries with backoff.
export const createTwentyAppRoutePublisher = ({
  apiUrl,
  apiKey,
  routePath,
  accepts,
  fetchImplementation = fetch,
}: TwentyAppRoutePublisherOptions): EventPublisher => ({
  publish: async (envelope) => {
    if (!accepts(envelope)) {
      return;
    }

    const response = await fetchImplementation(`${apiUrl.replace(/\/+$/, '')}${routePath}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${apiKey}`,
        'idempotency-key': envelope.id,
      },
      body: JSON.stringify(envelope),
    });

    if (!response.ok) {
      throw new Error(`App route ${routePath} answered ${response.status}`);
    }
  },
});

export const composePublishers = (publishers: EventPublisher[]): EventPublisher => ({
  publish: async (envelope) => {
    for (const publisher of publishers) {
      await publisher.publish(envelope);
    }
  },
});
