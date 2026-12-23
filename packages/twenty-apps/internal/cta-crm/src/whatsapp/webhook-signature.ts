import { createHmac, timingSafeEqual } from 'node:crypto';

export const isSameSecret = (provided: string, expected: string): boolean => {
  const providedBytes = Buffer.from(provided);
  const expectedBytes = Buffer.from(expected);
  return expectedBytes.length > 0 && providedBytes.length === expectedBytes.length && timingSafeEqual(providedBytes, expectedBytes);
};

export const isMetaSignatureValid = (appSecret: string, rawBody: string | undefined, signature: string | undefined): boolean =>
  appSecret !== '' &&
  rawBody !== undefined &&
  isSameSecret(signature ?? '', `sha256=${createHmac('sha256', appSecret).update(rawBody).digest('hex')}`);
