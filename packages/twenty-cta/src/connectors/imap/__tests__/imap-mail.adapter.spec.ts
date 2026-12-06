import { describe, expect, it } from 'vitest';

import { createImapMailAdapter } from '../imap-mail.adapter.js';
import { parseImapSettings, ZOHO_IMAP_HOSTS } from '../imap-settings.js';
import { extractMessageId } from '../message-id.js';
import { emailWithoutMessageId, htmlOnlyEmail, plainEnquiryEmail } from './email-fixtures.js';

const connection = {
  connectionId: '7d7e6f0a-1b2c-4d3e-8f90-a1b2c3d4e5f6',
  workspaceId: '11111111-1111-4111-8111-111111111111',
  adapterKey: 'imap-mail',
};

const normalize = async (rawBody: Buffer) => {
  const events = [];
  for await (const event of createImapMailAdapter().normalize({
    receiptId: 'receipt-1',
    connection,
    rawBody,
    receivedAt: new Date('2026-12-06T05:00:00.000Z'),
    providerTime: undefined,
  })) {
    events.push(event);
  }
  return events;
};

describe('IMAP settings', () => {
  it('defaults to TLS on 993 and the INBOX folder', () => {
    expect(parseImapSettings({ host: ZOHO_IMAP_HOSTS.com, username: 'mail@centraltradeagency.com' })).toEqual({
      host: 'imap.zoho.com',
      port: 993,
      secure: true,
      username: 'mail@centraltradeagency.com',
      folders: ['INBOX'],
      maxMessagesPerRun: 200,
    });
  });

  it('allows plain-text IMAP only against a local test server', () => {
    expect(() => parseImapSettings({ host: 'imap.zoho.in', username: 'u', secure: false })).toThrow(
      'Plain-text IMAP is only allowed against a local test server',
    );
    expect(parseImapSettings({ host: '127.0.0.1', port: 3143, username: 'u', secure: false }).secure).toBe(false);
  });
});

describe('Message-ID extraction', () => {
  it('reads and lowercases the header value', () => {
    expect(extractMessageId(plainEnquiryEmail)).toBe('<enquiry-001@example.com>');
  });

  it('ignores a Message-ID line that appears only in the body', () => {
    expect(extractMessageId(emailWithoutMessageId)).toBeUndefined();
  });
});

describe('IMAP mail adapter', () => {
  it('declares read-only capabilities with send handled elsewhere', () => {
    const { manifest } = createImapMailAdapter();
    const supported = manifest.capabilities.filter((capability) => capability.supported).map((capability) => capability.capability);

    expect(supported).toEqual(['receive', 'sync_history']);
    expect(createImapMailAdapter().send).toBeUndefined();
  });

  it('normalizes a plain-text enquiry into one message event', async () => {
    const [event] = await normalize(plainEnquiryEmail);

    expect(event).toMatchObject({
      type: 'comm.message.received',
      occurredAt: new Date('2026-12-06T04:00:00.000Z'),
      data: {
        channel: 'email',
        messageId: '<enquiry-001@example.com>',
        subject: 'Enquiry: Bacopa extract 20% - 500 kg CIF Hamburg',
        from: { address: 'lena@example.com', name: 'Lena Kraus' },
        to: [{ address: 'mail@cta.example', name: null }],
        attachments: [],
      },
    });
    expect(event?.data.text).toContain('500 kg Bacopa monnieri extract');
    expect(event?.subject).toMatch(/^thread:[0-9a-f]{32}$/);
  });

  it('turns HTML-only mail into text and keys the thread on the root reference', async () => {
    const [event] = await normalize(htmlOnlyEmail);
    const [sameThread] = await normalize(
      Buffer.from(htmlOnlyEmail.toString().replace('<lead-778@example.com>', '<lead-779@example.com>')),
    );

    expect(event?.data.text).toContain('2 MT Ashwagandha root powder');
    expect(event?.data.text).not.toContain('tracker.example.com');
    expect(sameThread?.subject).toBe(event?.subject);
  });
});
