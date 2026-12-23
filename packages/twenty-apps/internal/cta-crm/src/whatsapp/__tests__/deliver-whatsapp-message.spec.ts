import { describe, expect, it, vi } from 'vitest';

import type { ConversationState } from '../conversation-state';
import { deliverWhatsappMessage, type DeliverMessageInput } from '../deliver-whatsapp-message';
import { readWhatsappSettings } from '../whatsapp-settings';

const NOW = new Date('2026-12-23T12:00:00Z');
const CUSTOMER = '919800000001';
const RECENT = { lastInboundAt: '2026-12-23T10:00:00Z' };
const OLD = { lastInboundAt: '2026-12-21T10:00:00Z' };

const deliver = (
  input: Partial<DeliverMessageInput>,
  state: ConversationState | null,
  environment: Record<string, string> = { CTA_WHATSAPP_LIVE_SEND_ENABLED: 'true' },
) => {
  const graphApi = {
    sendText: vi.fn().mockResolvedValue('text-id'),
    sendTemplate: vi.fn().mockResolvedValue('template-id'),
    sendMedia: vi.fn().mockResolvedValue('media-id'),
  };
  const result = deliverWhatsappMessage({
    settings: readWhatsappSettings(environment),
    graphApi,
    store: { get: async <TValue>() => state as TValue | null, set: async () => undefined },
    threadExternalId: CUSTOMER,
    text: 'Hello',
    now: NOW,
    fetchImplementation: async () => new Response('file'),
    ...input,
  });
  return { graphApi, result };
};

const file = (contentType: string, size = 100) => ({ filename: 'coa', contentType, size, downloadUrl: 'https://crm.example.com/file' });
const WITH_TEMPLATE = { CTA_WHATSAPP_LIVE_SEND_ENABLED: 'true', CTA_WHATSAPP_OPENING_TEMPLATE: 'cta_opening' };

describe('deliverWhatsappMessage', () => {
  it('sends nothing to a customer while live sending is off', async () => {
    const { graphApi, result } = deliver({}, RECENT, {});
    await expect(result).rejects.toThrow('live WhatsApp sending is switched off');
    expect(graphApi.sendText).not.toHaveBeenCalled();
  });

  it('sends to a test number while live sending is off', async () => {
    const { result } = deliver({}, RECENT, { CTA_WHATSAPP_TEST_RECIPIENTS: '+91 98000 00001' });
    await expect(result).resolves.toBe('text-id');
  });

  it('replies with plain text within 24 hours', async () => {
    const { graphApi, result } = deliver({}, RECENT);
    await result;
    expect(graphApi.sendText).toHaveBeenCalledWith({ phoneDigits: CUSTOMER }, 'Hello');
  });

  it('replies to a customer whose number is hidden by their user ID', async () => {
    const { graphApi, result } = deliver({ threadExternalId: 'IN.1234' }, RECENT);
    await result;
    expect(graphApi.sendText).toHaveBeenCalledWith({ userId: 'IN.1234' }, 'Hello');
  });

  it.each([OLD, null])('refuses plain text after 24 hours or before any message', async (state) => {
    await expect(deliver({}, state).result).rejects.toThrow('only allows an approved template');
  });

  it('uses the approved template outside the window, on one line', async () => {
    const { graphApi, result } = deliver({ text: 'Dear Buyer,\n\nYour   sample is ready' }, OLD, WITH_TEMPLATE);
    await expect(result).resolves.toBe('template-id');
    expect(graphApi.sendTemplate).toHaveBeenCalledWith({ phoneDigits: CUSTOMER }, { name: 'cta_opening', language: 'en' }, 'Dear Buyer, Your sample is ready');
  });

  it('never writes first to a customer who replied STOP', async () => {
    const { graphApi, result } = deliver({}, { ...OLD, hasOptedOut: true }, WITH_TEMPLATE);
    await expect(result).rejects.toThrow('replied STOP');
    expect(graphApi.sendTemplate).not.toHaveBeenCalled();
  });

  it.each([
    ['application/pdf', 100, 'document'],
    ['image/png', 100, 'image'],
    ['image/png', 6 * 1024 * 1024, 'document'],
    ['image/webp', 100, 'document'],
  ])('sends %s of %i bytes as %s', async (contentType, size, kind) => {
    const { graphApi, result } = deliver({ attachments: [file(contentType, size)] }, RECENT);
    await result;
    expect(graphApi.sendMedia).toHaveBeenCalledWith({ phoneDigits: CUSTOMER }, expect.objectContaining({ kind }), 'Hello');
  });

  it('refuses several files at once', async () => {
    await expect(deliver({ attachments: [file('application/pdf'), file('application/pdf')] }, RECENT).result).rejects.toThrow('one file per message');
  });
});
