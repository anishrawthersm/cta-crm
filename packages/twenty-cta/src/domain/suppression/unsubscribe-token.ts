import { z } from 'zod';

import type { PayloadCipher } from '../../platform/crypto/payload-cipher.js';

const TOKEN_ASSOCIATED_DATA = 'cta-unsubscribe-token-v1';
// Unsubscribe links in old mail must keep working; RFC 8058 sets no expiry, CTA caps at ~13 months.
export const UNSUBSCRIBE_TOKEN_MAX_AGE_DAYS = 400;

const tokenSchema = z.object({ w: z.uuid(), e: z.string().min(3), l: z.string().nullable(), i: z.number() });

export type UnsubscribeTarget = { workspaceId: string; email: string; listId: string | undefined };

// Opaque and encrypted, so the recipient's address never appears in a URL or proxy log.
export const createUnsubscribeToken = (cipher: PayloadCipher, target: UnsubscribeTarget, issuedAt = new Date()): string => {
  const sealed = cipher.encrypt(
    Buffer.from(JSON.stringify({ w: target.workspaceId, e: target.email, l: target.listId ?? null, i: Math.floor(issuedAt.getTime() / 1000) })),
    TOKEN_ASSOCIATED_DATA,
  );

  return `${cipher.activeKeyId}.${sealed.toString('base64url')}`;
};

export const readUnsubscribeToken = (cipher: PayloadCipher, token: string, now = new Date()): UnsubscribeTarget | undefined => {
  const separator = token.indexOf('.');

  if (separator < 1) {
    return undefined;
  }

  try {
    const opened = cipher.decrypt(Buffer.from(token.slice(separator + 1), 'base64url'), token.slice(0, separator), TOKEN_ASSOCIATED_DATA);
    const parsed = tokenSchema.parse(JSON.parse(opened.toString('utf8')));

    if (now.getTime() / 1000 - parsed.i > UNSUBSCRIBE_TOKEN_MAX_AGE_DAYS * 86_400) {
      return undefined;
    }

    return { workspaceId: parsed.w, email: parsed.e, listId: parsed.l ?? undefined };
  } catch {
    return undefined;
  }
};
