import type { SendAppMessageAttachment } from 'twenty-sdk/logic-function';

import { isServiceWindowOpen, readConversationState, type KeyValueStore } from './conversation-state';
import { MAX_MEDIA_BYTES, type GraphApiClient, type MediaKind, type WhatsappRecipient } from './graph-api.client';
import { toDigits, type WhatsappSettings } from './whatsapp-settings';

const MAX_TEXT_LENGTH = 4096;
const MAX_CAPTION_LENGTH = 1024;
const MAX_TEMPLATE_TEXT_LENGTH = 900;
const MEGABYTE = 1024 * 1024;

const IMAGE_TYPES = new Set(['image/jpeg', 'image/png']);
const VIDEO_TYPES = new Set(['video/mp4', 'video/3gpp']);
const AUDIO_TYPES = new Set(['audio/aac', 'audio/amr', 'audio/mpeg', 'audio/mp4', 'audio/ogg']);

// Anything WhatsApp does not show inline, or that is too big to, still goes as a document.
const mediaKindOf = ({ contentType, size }: Pick<SendAppMessageAttachment, 'contentType' | 'size'>): MediaKind => {
  const type = contentType.split(';')[0]?.trim() ?? '';
  if (IMAGE_TYPES.has(type) && size <= 5 * MEGABYTE) return 'image';
  if (VIDEO_TYPES.has(type) && size <= 16 * MEGABYTE) return 'video';
  if (AUDIO_TYPES.has(type) && size <= 16 * MEGABYTE) return 'audio';
  return 'document';
};

export const isRecipientAllowed = (settings: Pick<WhatsappSettings, 'isLiveSendEnabled' | 'testRecipientDigits'>, threadExternalId: string) =>
  settings.isLiveSendEnabled || settings.testRecipientDigits.includes(threadExternalId);

// A thread is named after the customer's number, or after Meta's user ID when the number is hidden.
export const recipientOf = (threadExternalId: string): WhatsappRecipient =>
  toDigits(threadExternalId) === threadExternalId ? { phoneDigits: threadExternalId } : { userId: threadExternalId };

export type DeliverMessageInput = {
  settings: WhatsappSettings;
  graphApi: Pick<GraphApiClient, 'sendText' | 'sendTemplate' | 'sendMedia'>;
  store: KeyValueStore;
  threadExternalId: string;
  text: string;
  attachments?: SendAppMessageAttachment[];
  now?: Date;
  fetchImplementation?: typeof fetch;
};

export const deliverWhatsappMessage = async ({
  settings,
  graphApi,
  store,
  threadExternalId,
  text,
  attachments = [],
  now = new Date(),
  fetchImplementation = fetch,
}: DeliverMessageInput): Promise<string> => {
  if (!isRecipientAllowed(settings, threadExternalId)) {
    throw new Error('Not sent: live WhatsApp sending is switched off, and this number is not one of the test numbers in the CTA CRM settings.');
  }

  const recipient = recipientOf(threadExternalId);
  const state = await readConversationState(store, threadExternalId);
  const trimmedText = text.trim();

  if (!isServiceWindowOpen(state, now)) {
    if (state.hasOptedOut) throw new Error('Not sent: this customer replied STOP. Wait for them to write again.');
    if (settings.openingTemplate === undefined) {
      throw new Error('Not sent: the customer has not written in the last 24 hours, so WhatsApp only allows an approved template. Set the opening template in the CTA CRM settings.');
    }
    if (attachments.length > 0) throw new Error('Not sent: a file can only be sent within 24 hours of the customer writing. Send a text first.');
    if (trimmedText.length > MAX_TEMPLATE_TEXT_LENGTH) throw new Error(`Not sent: a first message can have at most ${MAX_TEMPLATE_TEXT_LENGTH} characters.`);
    // Meta rejects line breaks, tabs and long runs of spaces inside a template variable.
    return graphApi.sendTemplate(recipient, settings.openingTemplate, trimmedText.replace(/\s+/g, ' '));
  }

  const [attachment, ...otherAttachments] = attachments;
  if (attachment === undefined) {
    if (trimmedText.length > MAX_TEXT_LENGTH) throw new Error(`Not sent: a WhatsApp message can have at most ${MAX_TEXT_LENGTH} characters.`);
    return graphApi.sendText(recipient, trimmedText);
  }

  if (otherAttachments.length > 0) throw new Error('Not sent: WhatsApp takes one file per message. Send the files one at a time.');
  if (attachment.size > MAX_MEDIA_BYTES) throw new Error('Not sent: the file is larger than 25 MB.');
  if (trimmedText.length > MAX_CAPTION_LENGTH) throw new Error(`Not sent: text sent with a file can have at most ${MAX_CAPTION_LENGTH} characters.`);

  const kind = mediaKindOf(attachment);
  if (kind === 'audio' && trimmedText !== '') throw new Error('Not sent: WhatsApp cannot send text together with an audio file. Send them separately.');

  const download = await fetchImplementation(attachment.downloadUrl, { signal: AbortSignal.timeout(20_000) });
  if (!download.ok) throw new Error('Not sent: the attached file could not be read.');

  return graphApi.sendMedia(
    recipient,
    { content: new Uint8Array(await download.arrayBuffer()), contentType: attachment.contentType, filename: attachment.filename, kind },
    trimmedText,
  );
};
