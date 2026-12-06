import { createHmac, timingSafeEqual } from 'node:crypto';

export const TEST_CHANNEL_SIGNATURE_HEADER = 'x-cta-test-signature';
export const TEST_CHANNEL_TIMESTAMP_HEADER = 'x-cta-test-timestamp';
export const TEST_CHANNEL_SIGNATURE_TOLERANCE_SECONDS = 300;

const computeSignature = (secret: string, timestamp: string, rawBody: Buffer): string =>
  `v1=${createHmac('sha256', secret)
    .update(`${timestamp}.`)
    .update(rawBody)
    .digest('hex')}`;

export const signTestChannelPayload = (
  secret: string,
  rawBody: Buffer,
  timestamp: Date = new Date(),
): Record<string, string> => {
  const unixSeconds = Math.floor(timestamp.getTime() / 1000).toString();

  return {
    [TEST_CHANNEL_TIMESTAMP_HEADER]: unixSeconds,
    [TEST_CHANNEL_SIGNATURE_HEADER]: computeSignature(secret, unixSeconds, rawBody),
  };
};

export type TestChannelSignatureCheck =
  | { valid: true }
  | { valid: false; reason: 'invalid_signature' | 'stale_timestamp' };

// Signature covers the raw bytes plus the timestamp, so re-serialized JSON or replays fail.
export const verifyTestChannelSignature = (
  secret: string,
  headers: Record<string, string | undefined>,
  rawBody: Buffer,
  now: Date,
): TestChannelSignatureCheck => {
  const timestamp = headers[TEST_CHANNEL_TIMESTAMP_HEADER];
  const signature = headers[TEST_CHANNEL_SIGNATURE_HEADER];

  if (timestamp === undefined || signature === undefined || !/^\d+$/.test(timestamp)) {
    return { valid: false, reason: 'invalid_signature' };
  }

  const ageSeconds = Math.abs(now.getTime() / 1000 - Number(timestamp));

  if (ageSeconds > TEST_CHANNEL_SIGNATURE_TOLERANCE_SECONDS) {
    return { valid: false, reason: 'stale_timestamp' };
  }

  const expected = Buffer.from(computeSignature(secret, timestamp, rawBody));
  const provided = Buffer.from(signature);

  return expected.length === provided.length && timingSafeEqual(expected, provided)
    ? { valid: true }
    : { valid: false, reason: 'invalid_signature' };
};
