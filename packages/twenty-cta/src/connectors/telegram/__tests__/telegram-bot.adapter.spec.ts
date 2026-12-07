import { describe, expect, it } from 'vitest';

import type { CanonicalEvent } from '../../../contracts/channel-adapter.type.js';
import type { FetchLike } from '../../../outbound/email/email-provider.type.js';
import { createTelegramBotAdapter } from '../telegram-bot.adapter.js';
import { sendTelegramMessage, telegramBusinessReplyAllowed } from '../telegram-bot.client.js';

const adapter = createTelegramBotAdapter();
const connection = { connectionId: 'aaaaaaaa-0000-4000-8000-0000000000a7', workspaceId: '11111111-1111-4111-8111-111111111111', adapterKey: 'telegram-bot' };
const SECRET = 'synthetic-telegram-secret';
const body = (update: object) => Buffer.from(JSON.stringify(update));
const privateMessage = (text: string, extra: object = {}) => ({ update_id: 1001, message: { message_id: 7, date: 1765090800, chat: { id: 4242, type: 'private' }, from: { id: 4242, username: 'buyer_hint' }, text, ...extra } });

const accept = (rawBody: Buffer, secret = SECRET) =>
  adapter.acceptWebhook({ connection, webhookSecret: SECRET, headers: { 'x-telegram-bot-api-secret-token': secret }, query: {}, settings: {}, rawBody, receivedAt: new Date() });

const normalize = async (rawBody: Buffer, settings: Record<string, unknown> = {}) => {
  const events: CanonicalEvent[] = [];
  for await (const event of adapter.normalize({ receiptId: 'r1', connection, rawBody, receivedAt: new Date(), providerTime: undefined, settings })) events.push(event);
  return events;
};

describe('Telegram bot adapter', () => {
  it('checks the secret token header and dedupes on update_id', async () => {
    expect(await accept(body(privateMessage('Need Bacopa 200 kg')))).toMatchObject({ outcome: 'accepted', dedupeKey: 'update:1001', providerEventType: 'telegram.message' });
    expect(await accept(body(privateMessage('x')), 'wrong-secret-value-123')).toEqual({ outcome: 'rejected', reason: 'invalid_signature' });
    expect(await accept(Buffer.from('{"no":"update_id"}'))).toEqual({ outcome: 'rejected', reason: 'malformed_payload' });
  });

  it('normalizes a private message with an opaque subject and keeps it out of AI', async () => {
    const [event] = await normalize(body(privateMessage('Need Bacopa 200 kg')));

    expect(event).toMatchObject({ type: 'comm.message.received', data: { channel: 'telegram', chatType: 'private', text: 'Need Bacopa 200 kg', aiAllowed: false, from: { userId: '4242', usernameHint: 'buyer_hint' } } });
    expect(event?.subject).not.toContain('4242');
  });

  it('records group messages only from authorized groups', async () => {
    const group = { update_id: 1002, message: { message_id: 8, date: 1765090800, chat: { id: -100555, type: 'supergroup' }, from: { id: 1 }, text: 'hello', message_thread_id: 12 } };

    expect(await normalize(body(group))).toEqual([]);
    expect((await normalize(body(group), { authorizedGroupIds: ['-100555'] }))[0]).toMatchObject({ data: { topicId: '12' } });
  });

  it('turns /start <token> into a link request and STOP into an opt-out', async () => {
    const linked = await normalize(body(privateMessage('/start abcDEF0123456789xyz')));
    const stopped = await normalize(body(privateMessage('/stop')));

    expect(linked.map((event) => event.type)).toEqual(['comm.message.received', 'comm.identity.link_requested']);
    expect(linked[0]?.data.text).toBe('/start');
    expect(linked[1]?.data.linkToken).toBe('abcDEF0123456789xyz');
    expect(stopped[1]).toMatchObject({ type: 'comm.consent.changed', data: { contactPoint: { channel: 'telegram', userId: '4242' }, status: 'opted_out' } });
  });

  it('tracks business connections, business messages with a reply window, and deletions', async () => {
    const [connectionEvent] = await normalize(body({ update_id: 2, business_connection: { id: 'bc-1', user: { id: 9 }, user_chat_id: 9, date: 1765090800, is_enabled: true, rights: { can_reply: true } } }));
    const [businessMessage] = await normalize(body({ update_id: 3, business_message: { message_id: 1, date: 1765090800, chat: { id: 9, type: 'private' }, from: { id: 9 }, text: 'Hi', business_connection_id: 'bc-1' } }));
    const [deleted] = await normalize(body({ update_id: 4, deleted_business_messages: { business_connection_id: 'bc-1', chat: { id: 9, type: 'private' }, message_ids: [1, 2] } }));

    expect(connectionEvent).toMatchObject({ type: 'integration.connection.changed', data: { businessConnectionId: 'bc-1', isEnabled: true, canReply: true } });
    expect(businessMessage?.data.replyWindowExpiresAt).toBe(new Date((1765090800 + 86400) * 1000).toISOString());
    expect(deleted).toMatchObject({ type: 'comm.message.deleted', data: { messageIds: ['1', '2'] } });
  });

  it('checks business reply rights and the window before any reply', () => {
    const now = new Date('2026-12-07T12:00:00Z');
    expect(telegramBusinessReplyAllowed({ isEnabled: true, canReply: true }, '2026-12-07T13:00:00Z', now)).toEqual({ allowed: true, reason: 'within_window' });
    expect(telegramBusinessReplyAllowed({ isEnabled: true, canReply: false }, '2026-12-07T13:00:00Z', now).reason).toBe('no_reply_right');
    expect(telegramBusinessReplyAllowed({ isEnabled: true, canReply: true }, '2026-12-07T11:00:00Z', now).reason).toBe('reply_window_closed');
    expect(telegramBusinessReplyAllowed(undefined, undefined, now).reason).toBe('business_connection_disabled');
  });

  it('maps sendMessage results, honouring retry_after', async () => {
    const reply = (status: number, payload: object): FetchLike => async () => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(payload) });

    expect(await sendTelegramMessage('t', { chatId: '1', text: 'hi' }, reply(200, { ok: true, result: { message_id: 55 } }))).toEqual({ outcome: 'provider_accepted', providerMessageId: '55' });
    expect(await sendTelegramMessage('t', { chatId: '1', text: 'hi' }, reply(429, { ok: false, error_code: 429, parameters: { retry_after: 7 } }))).toEqual({ outcome: 'retryable', providerCode: 'telegram_429', retryAfterSeconds: 7 });
    expect(await sendTelegramMessage('t', { chatId: '1', text: 'hi' }, reply(403, { ok: false, error_code: 403, description: 'bot was blocked by the user' }))).toEqual({ outcome: 'definitively_rejected', providerCode: 'telegram_403' });
  });
});
