import { createHash } from 'node:crypto';

import { simpleParser, type AddressObject } from 'mailparser';

import type { CanonicalEvent, CapabilityDeclaration, ChannelAdapter, ChannelCapability } from '../../contracts/channel-adapter.type.js';

export const IMAP_MAIL_ADAPTER_KEY = 'imap-mail';
export const MAX_EVENT_TEXT_LENGTH = 20_000;

const declare = (capability: ChannelCapability, supported: boolean, setupGuidance?: string): CapabilityDeclaration => ({
  capability,
  supported,
  regions: ['IN', 'global'],
  accountTypes: ['zoho-mail', 'imap'],
  providerPermissions: supported ? ['IMAP read (EXAMINE only)'] : [],
  scopes: [],
  entitlements: supported ? ['IMAP access enabled on the mailbox', 'app-specific password'] : [],
  ...(setupGuidance === undefined ? {} : { setupGuidance }),
});

const addresses = (value: AddressObject | AddressObject[] | undefined) =>
  (Array.isArray(value) ? value : value === undefined ? [] : [value]).flatMap((group) =>
    group.value.map((entry) => ({ address: entry.address?.toLowerCase() ?? null, name: entry.name || null })),
  );

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

// Pull-based mail connector for Zoho Mail and other IMAP servers. Strictly read-only.
export const createImapMailAdapter = (): ChannelAdapter => ({
  manifest: {
    adapterKey: IMAP_MAIL_ADAPTER_KEY,
    manifestVersion: '1',
    displayName: 'Zoho Mail / IMAP (read-only)',
    documentationUrls: [
      'https://www.zoho.com/mail/help/imap-access.html',
      'https://datatracker.ietf.org/doc/html/rfc9051',
    ],
    capabilities: [
      declare('receive', true),
      declare('sync_history', true),
      declare('send', false, 'Sending goes through the EmailProvider adapters, never this read connector.'),
      declare('reply', false, 'Replies go through the EmailProvider adapters.'),
    ],
  },

  probe: async () => ({ state: 'verification_pending', checkedAt: new Date().toISOString(), details: { live: false } }),

  // IMAP has no provider callbacks; receipts come from sync only.
  acceptWebhook: async () => ({ outcome: 'rejected', reason: 'malformed_payload' }),

  async *normalize(receipt): AsyncIterable<CanonicalEvent> {
    const parsed = await simpleParser(receipt.rawBody, { skipImageLinks: true, skipTextToHtml: true });
    const sentAt = parsed.date ?? receipt.providerTime ?? receipt.receivedAt;
    const messageId = parsed.messageId?.toLowerCase() ?? null;
    const references = Array.isArray(parsed.references) ? parsed.references : parsed.references ? [parsed.references] : [];
    const threadRoot = references[0] ?? parsed.inReplyTo ?? messageId ?? receipt.receiptId;
    // HTML-to-text keeps image and tracker URLs as "[url]"; drop them so nothing downstream fetches them.
    const text = (parsed.text ?? '').replace(/\s*\[(?:https?|cid):[^\]\s]+\]/g, '').trim();

    yield {
      type: 'comm.message.received',
      occurredAt: sentAt,
      providerTime: receipt.providerTime,
      subject: `thread:${sha256(`${receipt.connection.connectionId}:${threadRoot}`).slice(0, 32)}`,
      data: {
        channel: 'email',
        connectionId: receipt.connection.connectionId,
        receiptId: receipt.receiptId,
        direction: 'inbound',
        messageId,
        inReplyTo: parsed.inReplyTo ?? null,
        references,
        subject: parsed.subject ?? '',
        from: addresses(parsed.from)[0] ?? null,
        to: addresses(parsed.to),
        cc: addresses(parsed.cc),
        replyTo: addresses(parsed.replyTo),
        sentAt: sentAt.toISOString(),
        text: text.slice(0, MAX_EVENT_TEXT_LENGTH),
        textTruncated: text.length > MAX_EVENT_TEXT_LENGTH,
        attachments: parsed.attachments.map((attachment) => ({
          filename: attachment.filename ?? null,
          contentType: attachment.contentType,
          size: attachment.size,
        })),
      },
    };
  },

  disconnect: async () => ({ state: 'disconnected', revokedAt: new Date().toISOString() }),
});
