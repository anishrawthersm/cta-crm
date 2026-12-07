import { randomBytes } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { createPayloadCipher, parseKeyring, readPayloadCipher } from '../payload-cipher.js';

const keyA = randomBytes(32).toString('base64');
const keyB = randomBytes(32).toString('base64');

describe('payload cipher', () => {
  it('round-trips and never stores the plaintext', () => {
    const cipher = createPayloadCipher(parseKeyring(`k1:${keyA}`));
    const sealed = cipher.encrypt(Buffer.from('From: buyer@example.com'), 'row-1');

    expect(sealed.includes(Buffer.from('buyer@example.com'))).toBe(false);
    expect(cipher.decrypt(sealed, 'k1', 'row-1').toString()).toBe('From: buyer@example.com');
  });

  it('refuses a ciphertext moved to another row or tampered with', () => {
    const cipher = createPayloadCipher(parseKeyring(`k1:${keyA}`));
    const sealed = cipher.encrypt(Buffer.from('secret'), 'row-1');

    expect(() => cipher.decrypt(sealed, 'k1', 'row-2')).toThrow();
    sealed.writeUInt8((sealed.at(-1) ?? 0) ^ 1, sealed.length - 1);
    expect(() => cipher.decrypt(sealed, 'k1', 'row-1')).toThrow();
  });

  it('decrypts with a retired key after rotation and encrypts with the new one', () => {
    const old = createPayloadCipher(parseKeyring(`k1:${keyA}`));
    const sealed = old.encrypt(Buffer.from('legacy'), 'row');
    const rotated = createPayloadCipher(parseKeyring(`k2:${keyB},k1:${keyA}`));

    expect(rotated.activeKeyId).toBe('k2');
    expect(rotated.decrypt(sealed, 'k1', 'row').toString()).toBe('legacy');
  });

  it('rejects malformed keys and requires a key in production', () => {
    expect(() => parseKeyring('k1:short')).toThrow();
    expect(() => readPayloadCipher({ NODE_ENV: 'production' })).toThrow(/required/);
    expect(readPayloadCipher({})).toBeUndefined();
  });
});
