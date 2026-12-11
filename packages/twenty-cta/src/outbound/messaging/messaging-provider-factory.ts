import { resolveCredentialReference } from '../../platform/credentials/credential-reference.js';
import type { FetchLike } from '../email/email-provider.type.js';
import { createExotelSmsSender } from './exotel-sms.sender.js';
import type { MessagingChannel, MessagingProvider } from './messaging-provider.type.js';
import { createTwilioSmsSender } from './twilio-sms.sender.js';
import { createWhatsAppCloudSender } from './whatsapp-cloud.sender.js';

export const MESSAGING_SENDER_CHANNELS = { 'whatsapp-cloud-send': 'whatsapp', 'sms-twilio-send': 'sms', 'sms-exotel-send': 'sms' } as const satisfies Record<string, MessagingChannel>;
export type MessagingSenderAdapterKey = keyof typeof MESSAGING_SENDER_CHANNELS;

export const isMessagingSenderAdapterKey = (value: string): value is MessagingSenderAdapterKey => Object.hasOwn(MESSAGING_SENDER_CHANNELS, value);

const text = (settings: Record<string, unknown>, name: string): string => {
  const value = settings[name];
  if (typeof value !== 'string' || value === '') throw new Error(`Sender setting ${name} is missing`);
  return value;
};
const optional = (settings: Record<string, unknown>, name: string) => (typeof settings[name] === 'string' && settings[name] !== '' ? (settings[name] as string) : undefined);

// Secrets come only from the connection's credential reference; settings hold non-secret values.
export const createMessagingProviderForConnection = (
  connection: { adapterKey: string; credentialRef: string | null; settings: Record<string, unknown> },
  environment: Record<string, string | undefined> = process.env,
  fetchImpl?: FetchLike,
): MessagingProvider => {
  if (connection.credentialRef === null) throw new Error('Sender has no credential reference');
  const secret = resolveCredentialReference(connection.credentialRef, environment);
  const { settings } = connection;
  const callback = optional(settings, 'statusCallbackUrl');

  switch (connection.adapterKey) {
    case 'whatsapp-cloud-send':
      return createWhatsAppCloudSender({ phoneNumberId: text(settings, 'phoneNumberId'), accessToken: secret, ...(optional(settings, 'apiVersion') === undefined ? {} : { apiVersion: optional(settings, 'apiVersion') as string }) }, fetchImpl);
    case 'sms-twilio-send': {
      const from = optional(settings, 'from');
      const messagingServiceSid = optional(settings, 'messagingServiceSid');
      if (from === undefined && messagingServiceSid === undefined) throw new Error('Sender setting from or messagingServiceSid is missing');
      return createTwilioSmsSender({ accountSid: text(settings, 'accountSid'), authToken: secret, ...(from === undefined ? {} : { from }), ...(messagingServiceSid === undefined ? {} : { messagingServiceSid }), ...(callback === undefined ? {} : { statusCallbackUrl: callback }) }, fetchImpl);
    }
    case 'sms-exotel-send':
      return createExotelSmsSender({ subdomain: text(settings, 'subdomain'), accountSid: text(settings, 'accountSid'), apiKey: text(settings, 'apiKey'), apiToken: secret, senderId: text(settings, 'senderId'), dltEntityId: text(settings, 'dltEntityId'), ...(callback === undefined ? {} : { statusCallbackUrl: callback }) }, fetchImpl);
    default:
      throw new Error(`Unknown messaging sender adapter ${connection.adapterKey}`);
  }
};
