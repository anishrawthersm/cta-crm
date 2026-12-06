import { describe, expect, it } from 'vitest';

import { createEventEnvelope } from '../../../contracts/event-envelope.js';
import { createTwentyAppRoutePublisher } from '../twenty-app-route.publisher.js';

const envelope = (channel: string) =>
  createEventEnvelope({
    id: '0b3c5d7e-1111-4222-8333-444455556666',
    source: '/cta/connectors/imap-mail/x',
    type: 'comm.message.received',
    time: '2026-12-06T04:00:00.000Z',
    tenantid: '11111111-1111-4111-8111-111111111111',
    correlationid: 'corr',
    data: { channel },
  });

describe('Twenty app route publisher', () => {
  it('posts matching events with the event ID as idempotency key', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const publisher = createTwentyAppRoutePublisher({
      apiUrl: 'http://twenty.local/',
      apiKey: 'test-key',
      routePath: '/s/enquiries/ingest',
      accepts: (event) => event.data.channel === 'email',
      fetchImplementation: async (url, init) => {
        calls.push({ url: String(url), init: init ?? {} });
        return new Response('{}', { status: 200 });
      },
    });

    await publisher.publish(envelope('email'));
    await publisher.publish(envelope('test-channel'));

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('http://twenty.local/s/enquiries/ingest');
    expect(calls[0]?.init.headers).toMatchObject({
      authorization: 'Bearer test-key',
      'idempotency-key': '0b3c5d7e-1111-4222-8333-444455556666',
    });
  });

  it('throws on a non-2xx answer so the relay retries', async () => {
    const publisher = createTwentyAppRoutePublisher({
      apiUrl: 'http://twenty.local',
      apiKey: 'k',
      routePath: '/s/enquiries/ingest',
      accepts: () => true,
      fetchImplementation: async () => new Response('', { status: 503 }),
    });

    await expect(publisher.publish(envelope('email'))).rejects.toThrow('App route /s/enquiries/ingest answered 503');
  });
});
