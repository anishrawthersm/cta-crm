import type { FetchLike } from '../email/email-provider.type.js';
import { defaultFetch, postForSubmission, type MessagingProvider } from './messaging-provider.type.js';

export type ExotelSmsSenderConfig = { subdomain: string; accountSid: string; apiKey: string; apiToken: string; senderId: string; dltEntityId: string; statusCallbackUrl?: string };

// Exotel SMS (India): every message names the DLT entity and the approved template.
export const createExotelSmsSender = (config: ExotelSmsSenderConfig, fetchImpl: FetchLike = defaultFetch): MessagingProvider => ({
  key: 'sms-exotel-send',
  channel: 'sms',
  send: (message) => {
    const form = new URLSearchParams({ From: config.senderId, To: message.to, Body: message.text ?? '', DltEntityId: config.dltEntityId, DltTemplateId: message.dltTemplateId ?? '' });
    if (config.statusCallbackUrl !== undefined) form.set('StatusCallback', config.statusCallbackUrl);

    return postForSubmission(
      fetchImpl,
      `https://${config.subdomain}/v1/Accounts/${encodeURIComponent(config.accountSid)}/Sms/send.json`,
      { headers: { authorization: `Basic ${Buffer.from(`${config.apiKey}:${config.apiToken}`).toString('base64')}`, 'content-type': 'application/x-www-form-urlencoded' }, body: form.toString() },
      'exotel',
      (response) => (response as { SMSMessage?: { Sid?: unknown } }).SMSMessage?.Sid,
    );
  },
});
