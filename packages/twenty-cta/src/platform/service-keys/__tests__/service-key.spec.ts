import { describe, expect, it } from 'vitest';

import { parseIfMatch } from '../../../ingress/internal-api-routes.js';
import { generateServiceKey, hashServiceKey, hasScope, isServiceKeyScope, keyHashMatches, keyStatus, parseServiceKey } from '../service-key.js';

const NOW = new Date('2026-12-17T06:00:00Z');

describe('service keys', () => {
  it('embeds the row id, stores only a hash and matches only the exact key', () => {
    const { id, key, keyHash } = generateServiceKey();

    expect(key).toMatch(/^cta_sk_[0-9a-f]{32}_[A-Za-z0-9_-]{43}$/);
    expect(parseServiceKey(key)).toEqual({ id });
    expect(keyHash).toBe(hashServiceKey(key));
    expect(keyHash).not.toContain(key.slice(-43));
    expect(keyHashMatches(key, keyHash)).toBe(true);
    expect(keyHashMatches(`${key.slice(0, -1)}${key.endsWith('A') ? 'B' : 'A'}`, keyHash)).toBe(false);
    expect(parseServiceKey('z'.repeat(40))).toBeUndefined();
  });

  it('reads expiry and revocation against the clock', () => {
    const later = new Date('2027-01-01T00:00:00Z');
    expect(keyStatus({ expiresAt: later, revokedAt: null }, NOW)).toBe('active');
    expect(keyStatus({ expiresAt: NOW, revokedAt: null }, NOW)).toBe('expired');
    expect(keyStatus({ expiresAt: later, revokedAt: NOW }, NOW)).toBe('revoked');
  });

  it('knows its scopes and grants only those listed', () => {
    expect(isServiceKeyScope('webhooks:manage')).toBe(true);
    expect(isServiceKeyScope('admin')).toBe(false);
    expect(hasScope(['read-only'], 'read-only')).toBe(true);
    expect(hasScope(['read-only'], 'messages:write')).toBe(false);
  });

  it('reads If-Match as the version number the caller last saw', () => {
    expect(parseIfMatch('"3"')).toBe(3);
    expect(parseIfMatch('W/"12"')).toBe(12);
    expect(parseIfMatch('4')).toBe(4);
    expect(parseIfMatch('*')).toBeUndefined();
    expect(parseIfMatch('"0"')).toBeUndefined();
    expect(parseIfMatch(undefined)).toBeUndefined();
  });
});
