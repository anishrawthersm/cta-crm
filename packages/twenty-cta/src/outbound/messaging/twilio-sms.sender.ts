import type { FetchLike } from '../email/email-provider.type.js';
import { defaultFetch, postForSubmission, type MessagingProvider } from './messaging-provider.type.js';

export type TwilioSmsSenderConfig = { accountSid: string; authToken: string; from?: string; messagingServiceSid?: string; statusCallbackUrl?: string; apiBaseUrl?: string };

// Twilio Messages API. India DLT registration is held on the Twilio account; the gate still
// requires a DLT template ID for +91 so CTA keeps the record.
export const createTwilioSmsSender = (config: TwilioSmsSenderConfig, fetchImpl: FetchLike = defaultFetch): MessagingProvider => ({
  key: 'sms-twilio-send',
  channel: 'sms',
  send: (message) => {
    const form = new URLSearchParams({ To: message.to, Body: message.text ?? '' });
    if (config.messagingServiceSid !== undefined) form.set('MessagingServiceSid', config.messagingServiceSid);
    else if (config.from !== undefined) form.set('From', config.from);
    if (config.statusCallbackUrl !== undefined) form.set('StatusCallback', config.statusCallbackUrl);

    return postForSubmission(
      fetchImpl,
      `${config.apiBaseUrl ?? 'https://api.twilio.com'}/2010-04-01/Accounts/${encodeURIComponent(config.accountSid)}/Messages.json`,
      {
        headers: { authorization: `Basic ${Buffer.from(`${config.accountSid}:${config.authToken}`).toString('base64')}`, 'content-type': 'application/x-www-form-urlencoded', 'idempotency-key': message.logicalSendId.slice(0, 64) },
        body: form.toString(),
      },
      'twilio',
      (response) => (response as { sid?: unknown }).sid,
    );
  },
});
