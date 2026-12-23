import { createHmac } from 'node:crypto';

import type { WhatsappSettings } from './whatsapp-settings';

const REQUEST_TIMEOUT_MILLISECONDS = 15_000;
export const MAX_MEDIA_BYTES = 25 * 1024 * 1024;

// Meta error codes: https://developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes
const PLAIN_REASONS: Record<number, string> = {
  190: 'Meta no longer accepts the WhatsApp access token. Reconnect WhatsApp in the CRM settings with a new one.',
  130429: 'WhatsApp is receiving too many messages from this number. Wait a minute and try again.',
  131026: 'This number cannot receive the message. It may not be on WhatsApp.',
  131030: 'This number is not on the allowed list of the Meta test number.',
  131042: 'Meta refused the message because of a payment problem on the WhatsApp account.',
  131047: 'More than 24 hours have passed since the customer last wrote, so only an approved template can be sent.',
  131056: 'Too many messages were sent to this customer in a short time. Wait a little and try again.',
  132001: 'The opening template does not exist in this language, or Meta has not approved it yet.',
};

export const describeMetaError = (code: number | undefined, message: string | undefined): string =>
  (code === undefined ? undefined : PLAIN_REASONS[code]) ?? `WhatsApp refused the message: ${message ?? 'no reason given'}${code === undefined ? '' : ` (code ${code})`}`;

export class GraphApiError extends Error {
  constructor(
    readonly code: number | undefined,
    readonly status: number,
    message: string | undefined,
  ) {
    super(describeMetaError(code, message));
    this.name = 'GraphApiError';
  }

  get isAuthFailure() {
    return this.code === 190;
  }

  get isTemporary() {
    return this.status === 429 || this.status >= 500;
  }
}

export type WhatsappRecipient = { phoneDigits: string } | { userId: string };
export type MediaKind = 'image' | 'video' | 'audio' | 'document';
export type GraphApiClient = ReturnType<typeof createGraphApiClient>;

type GraphResponse = Record<string, unknown> & { error?: { code?: number; message?: string; error_data?: { details?: string } } };

const addressOf = (recipient: WhatsappRecipient) =>
  'phoneDigits' in recipient ? { to: recipient.phoneDigits } : { recipient: recipient.userId };

const readWithinLimit = async (response: Response): Promise<Uint8Array> => {
  const chunks: Uint8Array[] = [];
  let size = 0;

  const reader = response.body?.getReader();

  for (let part = await reader?.read(); part?.value !== undefined; part = await reader?.read()) {
    size += part.value.byteLength;
    if (size > MAX_MEDIA_BYTES) {
      await reader?.cancel();
      throw new GraphApiError(undefined, 413, 'the file is larger than 25 MB');
    }
    chunks.push(part.value);
  }

  return Buffer.concat(chunks);
};

export const createGraphApiClient = (
  settings: Pick<WhatsappSettings, 'graphUrl' | 'phoneNumberId' | 'appSecret'>,
  accessToken: string,
  fetchImplementation: typeof fetch = fetch,
) => {
  const call = async (path: string, init: { method?: string; json?: unknown; form?: FormData } = {}): Promise<GraphResponse> => {
    const url = new URL(`${settings.graphUrl}/${path}`);
    if (settings.appSecret !== '') {
      url.searchParams.set('appsecret_proof', createHmac('sha256', settings.appSecret).update(accessToken).digest('hex'));
    }

    const response = await fetchImplementation(url, {
      method: init.method ?? 'GET',
      headers: { authorization: `Bearer ${accessToken}`, ...(init.json === undefined ? {} : { 'content-type': 'application/json' }) },
      body: init.json === undefined ? init.form : JSON.stringify(init.json),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MILLISECONDS),
    });
    const body = (await response.json().catch(() => ({}))) as GraphResponse;

    if (!response.ok || body.error !== undefined) {
      throw new GraphApiError(body.error?.code, response.status, body.error?.error_data?.details ?? body.error?.message);
    }
    return body;
  };

  const send = async (recipient: WhatsappRecipient, content: Record<string, unknown>): Promise<string> => {
    let body: GraphResponse;
    try {
      body = await call(`${settings.phoneNumberId}/messages`, {
        method: 'POST',
        json: { messaging_product: 'whatsapp', recipient_type: 'individual', ...addressOf(recipient), ...content },
      });
    } catch (error) {
      if (error instanceof GraphApiError && error.status < 500) throw error;
      throw new Error('WhatsApp did not confirm the message, so it may or may not have been sent. Check with the customer before sending it again.', { cause: error });
    }

    const messageId = (body.messages as { id?: string }[] | undefined)?.[0]?.id;
    if (!messageId) throw new Error('WhatsApp accepted the request but returned no message ID, so delivery is not confirmed.');
    return messageId;
  };

  return {
    getPhoneNumber: async () => {
      const body = await call(`${settings.phoneNumberId}?fields=display_phone_number,verified_name`);
      return { displayPhoneNumber: String(body.display_phone_number ?? ''), verifiedName: String(body.verified_name ?? '') };
    },
    sendText: (recipient: WhatsappRecipient, text: string) => send(recipient, { type: 'text', text: { preview_url: false, body: text } }),
    sendTemplate: (recipient: WhatsappRecipient, template: { name: string; language: string }, text: string) =>
      send(recipient, {
        type: 'template',
        template: {
          name: template.name,
          language: { code: template.language },
          components: [{ type: 'body', parameters: [{ type: 'text', text }] }],
        },
      }),
    sendMedia: async (recipient: WhatsappRecipient, file: { content: Uint8Array; contentType: string; filename: string; kind: MediaKind }, caption: string) => {
      const form = new FormData();
      form.set('messaging_product', 'whatsapp');
      form.set('type', file.contentType);
      form.set('file', new Blob([Buffer.from(file.content)], { type: file.contentType }), file.filename);
      const { id } = await call(`${settings.phoneNumberId}/media`, { method: 'POST', form });

      return send(recipient, {
        type: file.kind,
        [file.kind]: { id, ...(caption === '' ? {} : { caption }), ...(file.kind === 'document' ? { filename: file.filename } : {}) },
      });
    },
    markAsRead: (messageId: string) =>
      call(`${settings.phoneNumberId}/messages`, { method: 'POST', json: { messaging_product: 'whatsapp', status: 'read', message_id: messageId } }),
    downloadMedia: async (mediaId: string): Promise<Uint8Array> => {
      const { url } = await call(encodeURIComponent(mediaId));
      const response = await fetchImplementation(String(url), {
        headers: { authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MILLISECONDS),
      });
      if (!response.ok) throw new GraphApiError(undefined, response.status, 'the file could not be downloaded');
      return readWithinLimit(response);
    },
  };
};
