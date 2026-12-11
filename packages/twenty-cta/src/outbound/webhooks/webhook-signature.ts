import { createHmac, timingSafeEqual } from 'node:crypto';

// Standard Webhooks format (standardwebhooks.com): HMAC-SHA256 over "<id>.<timestamp>.<body>",
// sent as "v1,<base64>"; several space-separated signatures during a secret rotation.
export const signWebhook = (secret: string, id: string, timestamp: number, body: string) =>
  `v1,${createHmac('sha256', secret).update(`${id}.${timestamp}.${body}`).digest('base64')}`;

export const webhookHeaders = (secrets: readonly string[], id: string, timestamp: number, body: string, schemaVersion: string): Record<string, string> => ({
  'content-type': 'application/json',
  'webhook-id': id,
  'webhook-timestamp': String(timestamp),
  'webhook-signature': secrets.map((secret) => signWebhook(secret, id, timestamp, body)).join(' '),
  'x-cta-schema-version': schemaVersion,
});

export const DEFAULT_TOLERANCE_SECONDS = 300;

// Reference receiver check for other CTA engines: right signature, fresh timestamp.
export const verifyWebhook = (
  secret: string,
  headers: { 'webhook-id'?: string; 'webhook-timestamp'?: string; 'webhook-signature'?: string },
  body: string,
  now: Date = new Date(),
  toleranceSeconds = DEFAULT_TOLERANCE_SECONDS,
): boolean => {
  const id = headers['webhook-id'];
  const timestamp = Number(headers['webhook-timestamp']);
  if (id === undefined || !Number.isInteger(timestamp) || Math.abs(now.getTime() / 1000 - timestamp) > toleranceSeconds) return false;

  const expected = Buffer.from(signWebhook(secret, id, timestamp, body));
  return (headers['webhook-signature'] ?? '').split(' ').some((candidate) => {
    const given = Buffer.from(candidate);
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
};
