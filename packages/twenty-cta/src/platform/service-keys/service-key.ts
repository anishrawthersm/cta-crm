import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

// Spec R-4-10 service account scopes. 'read-only' covers every GET route except the audit trail.
export const SERVICE_KEY_SCOPES = [
  'read-only',
  'enquiries:write',
  'messages:write',
  'suppressions:write',
  'verifications:write',
  'webhooks:manage',
  'ai:use',
  'audit:read',
  'controls:manage',
] as const;

export type ServiceKeyScope = (typeof SERVICE_KEY_SCOPES)[number];

export const ADMIN_PRINCIPAL = 'admin-token';
export const DEFAULT_KEY_LIFETIME_DAYS = 90;
export const MAX_KEY_LIFETIME_DAYS = 366;

const KEY_PATTERN = /^cta_sk_([0-9a-f]{32})_([A-Za-z0-9_-]{43})$/;

export const isServiceKeyScope = (value: string): value is ServiceKeyScope =>
  (SERVICE_KEY_SCOPES as readonly string[]).includes(value);

export const hashServiceKey = (key: string) => createHash('sha256').update(key).digest('hex');

// The key embeds its row id so a lookup needs no scan; only the hash of the whole key is stored.
export const generateServiceKey = () => {
  const id = randomUUID();
  const key = `cta_sk_${id.replaceAll('-', '')}_${randomBytes(32).toString('base64url')}`;
  return { id, key, keyHash: hashServiceKey(key) };
};

export const parseServiceKey = (value: string): { id: string } | undefined => {
  const match = KEY_PATTERN.exec(value);
  if (match === null) return undefined;
  const hex = match[1] as string;
  return { id: `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}` };
};

export const keyHashMatches = (key: string, storedHash: string) => {
  const provided = Buffer.from(hashServiceKey(key), 'hex');
  const stored = Buffer.from(storedHash, 'hex');
  return provided.length === stored.length && timingSafeEqual(provided, stored);
};

export type KeyStatus = 'active' | 'expired' | 'revoked';

export const keyStatus = (key: { expiresAt: Date; revokedAt: Date | null }, now: Date): KeyStatus =>
  key.revokedAt !== null && key.revokedAt <= now ? 'revoked' : key.expiresAt <= now ? 'expired' : 'active';

export const hasScope = (scopes: readonly string[], required: ServiceKeyScope) => scopes.includes(required);
