import type { FetchLike } from '../email/email-provider.type.js';
import { defaultFetch, postForSubmission, type MessagingProvider } from './messaging-provider.type.js';

export type WhatsAppCloudSenderConfig = { phoneNumberId: string; accessToken: string; apiVersion?: string; apiBaseUrl?: string };

// Meta WhatsApp Cloud API: POST /{version}/{phone-number-id}/messages. Template or text.
export const createWhatsAppCloudSender = (config: WhatsAppCloudSenderConfig, fetchImpl: FetchLike = defaultFetch): MessagingProvider => ({
  key: 'whatsapp-cloud-send',
  channel: 'whatsapp',
  send: (message) => {
    const body = message.template !== undefined
      ? {
          messaging_product: 'whatsapp',
          to: message.to.replace(/^\+/, ''),
          type: 'template',
          template: {
            name: message.template.name,
            language: { code: message.template.language },
            ...(message.template.parameters.length === 0 ? {} : { components: [{ type: 'body', parameters: message.template.parameters.map((text) => ({ type: 'text', text })) }] }),
          },
        }
      : { messaging_product: 'whatsapp', to: message.to.replace(/^\+/, ''), type: 'text', text: { preview_url: false, body: message.text ?? '' } };

    return postForSubmission(
      fetchImpl,
      `${config.apiBaseUrl ?? 'https://graph.facebook.com'}/${config.apiVersion ?? 'v21.0'}/${encodeURIComponent(config.phoneNumberId)}/messages`,
      { headers: { authorization: `Bearer ${config.accessToken}`, 'content-type': 'application/json' }, body: JSON.stringify(body) },
      'whatsapp',
      (response) => (response as { messages?: { id?: unknown }[] }).messages?.[0]?.id,
    );
  },
});
