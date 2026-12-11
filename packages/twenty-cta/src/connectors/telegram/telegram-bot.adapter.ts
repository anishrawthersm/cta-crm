import { createHash, timingSafeEqual } from 'node:crypto';

import type { CanonicalEvent, CapabilityDeclaration, ChannelAdapter, ChannelCapability } from '../../contracts/channel-adapter.type.js';
import { detectConsentKeyword } from '../messaging/consent-keywords.js';

export const TELEGRAM_BOT_ADAPTER_KEY = 'telegram-bot';

// Bot API updates CTA subscribes to (setWebhook allowed_updates). Others are acknowledged and dropped.
export const TELEGRAM_ALLOWED_UPDATES = ['message', 'edited_message', 'business_connection', 'business_message', 'edited_business_message', 'deleted_business_messages'] as const;

type TelegramUser = { id: number; is_bot?: boolean; username?: string; first_name?: string; last_name?: string };
type TelegramChat = { id: number; type: 'private' | 'group' | 'supergroup' | 'channel'; title?: string };
type TelegramMessage = {
  message_id: number;
  date: number;
  edit_date?: number;
  chat: TelegramChat;
  from?: TelegramUser;
  text?: string;
  caption?: string;
  message_thread_id?: number;
  business_connection_id?: string;
  photo?: unknown[];
  document?: unknown;
  voice?: unknown;
  video?: unknown;
};
type TelegramUpdate = {
  update_id: number;
  message?: TelegramMessage;
  edited_message?: TelegramMessage;
  business_message?: TelegramMessage;
  edited_business_message?: TelegramMessage;
  deleted_business_messages?: { business_connection_id: string; chat: TelegramChat; message_ids: number[] };
  business_connection?: { id: string; user: TelegramUser; user_chat_id: number; date: number; is_enabled: boolean; rights?: { can_reply?: boolean } };
};

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

const parseUpdate = (rawBody: Buffer): TelegramUpdate | undefined => {
  try {
    const parsed = JSON.parse(rawBody.toString('utf8')) as Partial<TelegramUpdate>;
    return Number.isSafeInteger(parsed.update_id) ? (parsed as TelegramUpdate) : undefined;
  } catch {
    return undefined;
  }
};

const declare = (capability: ChannelCapability, supported: boolean, setupGuidance?: string): CapabilityDeclaration => ({
  capability,
  supported,
  regions: ['global'],
  accountTypes: ['telegram-bot', 'telegram-business-bot'],
  providerPermissions: supported ? ['Bot token from BotFather; business mode needs the account to connect the bot with reply rights'] : [],
  scopes: [],
  entitlements: [],
  ...(setupGuidance === undefined ? {} : { setupGuidance }),
});

const messageKind = (message: TelegramMessage) =>
  message.photo ? 'photo' : message.document ? 'document' : message.voice ? 'voice' : message.video ? 'video' : message.text !== undefined ? 'text' : 'other';

// The opaque subject never carries the Telegram user ID or username.
const subjectFor = (connectionId: string, chatId: number) => `telegram:${sha256(`${connectionId}:${chatId}`).slice(0, 32)}`;

// Telegram's private-chat reply window for business bots (spec §6.7): replies only within 24 hours.
export const TELEGRAM_BUSINESS_REPLY_WINDOW_MS = 24 * 60 * 60 * 1000;

// Standard and connected business bots over the Bot API webhook (spec §6.7). Media is recorded as
// metadata only. Telegram content is marked as not for AI until an approved data policy exists.
export const createTelegramBotAdapter = (): ChannelAdapter => ({
  manifest: {
    adapterKey: TELEGRAM_BOT_ADAPTER_KEY,
    manifestVersion: '1',
    displayName: 'Telegram bot',
    documentationUrls: ['https://core.telegram.org/bots/api#setwebhook', 'https://core.telegram.org/api/bots/connected-business-bots'],
    capabilities: [
      declare('receive', true),
      declare('join_group_flows', true, 'Only groups listed in settings.authorizedGroupIds are recorded; privacy mode decides what the bot sees.'),
      declare('unsubscribe', true),
      declare('send', false, 'The Bot API client exists (telegram-bot.client.ts) but no dispatcher sends Telegram messages yet.'),
      declare('send_media', false, 'Media download and scanning are not built.'),
    ],
  },

  probe: async () => ({ state: 'verification_pending', checkedAt: new Date().toISOString(), details: { live: false } }),

  // setWebhook secret_token arrives in X-Telegram-Bot-Api-Secret-Token on every update.
  acceptWebhook: async ({ webhookSecret, headers, rawBody }) => {
    if (webhookSecret === undefined) return { outcome: 'rejected', reason: 'missing_credentials' };

    const provided = Buffer.from(headers['x-telegram-bot-api-secret-token'] ?? '');
    const expected = Buffer.from(webhookSecret);
    if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) return { outcome: 'rejected', reason: 'invalid_signature' };

    const update = parseUpdate(rawBody);
    if (update === undefined) return { outcome: 'rejected', reason: 'malformed_payload' };

    const type = TELEGRAM_ALLOWED_UPDATES.find((name) => update[name] !== undefined) ?? 'unsubscribed';
    return { outcome: 'accepted', dedupeKey: `update:${update.update_id}`, dedupeBasis: 'provider_event_id', providerEventType: `telegram.${type}`, providerTime: undefined };
  },

  async *normalize(receipt): AsyncIterable<CanonicalEvent> {
    const update = parseUpdate(receipt.rawBody) as TelegramUpdate;
    const connectionId = receipt.connection.connectionId;
    const base = { channel: 'telegram', provider: 'telegram', connectionId, receiptId: receipt.receiptId, updateId: update.update_id, aiAllowed: false };

    if (update.business_connection !== undefined) {
      const connection = update.business_connection;
      yield {
        type: 'integration.connection.changed',
        occurredAt: receipt.receivedAt,
        providerTime: new Date(connection.date * 1000),
        subject: subjectFor(connectionId, connection.user_chat_id),
        data: { ...base, businessConnectionId: connection.id, isEnabled: connection.is_enabled, canReply: connection.rights?.can_reply === true },
      };
      return;
    }

    if (update.deleted_business_messages !== undefined) {
      const deleted = update.deleted_business_messages;
      yield {
        type: 'comm.message.deleted',
        occurredAt: receipt.receivedAt,
        providerTime: undefined,
        subject: subjectFor(connectionId, deleted.chat.id),
        data: { ...base, businessConnectionId: deleted.business_connection_id, chatId: String(deleted.chat.id), messageIds: deleted.message_ids.map(String) },
      };
      return;
    }

    const message = update.message ?? update.edited_message ?? update.business_message ?? update.edited_business_message;
    if (message === undefined || message.from?.is_bot === true) return;

    const groups = receipt.settings?.authorizedGroupIds;
    const authorizedGroups = new Set(Array.isArray(groups) ? groups.map(String) : []);
    if (message.chat.type !== 'private' && !authorizedGroups.has(String(message.chat.id))) return;

    const subject = subjectFor(connectionId, message.chat.id);
    const text = message.text ?? message.caption ?? '';
    const sentAt = new Date(message.date * 1000);
    const startToken = /^\/start\s+([A-Za-z0-9_-]{16,64})$/.exec(text.trim())?.[1];

    yield {
      type: 'comm.message.received',
      occurredAt: receipt.receivedAt,
      providerTime: sentAt,
      subject,
      data: {
        ...base,
        direction: 'inbound',
        edited: message.edit_date !== undefined,
        chatId: String(message.chat.id),
        chatType: message.chat.type,
        messageId: String(message.message_id),
        topicId: message.message_thread_id === undefined ? null : String(message.message_thread_id),
        businessConnectionId: message.business_connection_id ?? null,
        // Usernames and display names are hints only (spec §6.7); identity comes from a link token.
        from: { userId: message.from === undefined ? null : String(message.from.id), usernameHint: message.from?.username ?? null },
        text: startToken === undefined ? text : '/start',
        kind: messageKind(message),
        ...(message.business_connection_id === undefined ? {} : { replyWindowExpiresAt: new Date(sentAt.getTime() + TELEGRAM_BUSINESS_REPLY_WINDOW_MS).toISOString() }),
      },
    };

    if (startToken !== undefined && message.chat.type === 'private') {
      yield {
        type: 'comm.identity.link_requested',
        occurredAt: receipt.receivedAt,
        providerTime: sentAt,
        subject,
        data: { ...base, linkToken: startToken, userId: message.from === undefined ? null : String(message.from.id), chatId: String(message.chat.id) },
      };
    }

    const consent = detectConsentKeyword(text.replace(/^\//, ''));
    if (consent !== undefined && message.chat.type === 'private' && message.from !== undefined && startToken === undefined) {
      yield {
        type: 'comm.consent.changed',
        occurredAt: receipt.receivedAt,
        providerTime: sentAt,
        subject,
        data: { ...base, contactPoint: { channel: 'telegram', userId: String(message.from.id) }, status: consent, purpose: 'all', evidence: { keyword: text.trim(), messageId: String(message.message_id) } },
      };
    }
  },

  disconnect: async () => ({ state: 'disconnected', revokedAt: new Date().toISOString() }),
});
