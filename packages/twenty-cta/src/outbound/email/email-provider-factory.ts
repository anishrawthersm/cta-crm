import { resolveCredentialReference } from '../../platform/credentials/credential-reference.js';
import type { EmailProvider, FetchLike } from './email-provider.type.js';
import { createSesEmailProvider } from './ses.provider.js';
import { createSmtpEmailProvider } from './smtp.provider.js';
import { createZeptoMailEmailProvider } from './zeptomail.provider.js';

export const EMAIL_SENDER_ADAPTER_KEYS = ['email-smtp', 'email-zeptomail', 'email-ses'] as const;
export type EmailSenderAdapterKey = (typeof EMAIL_SENDER_ADAPTER_KEYS)[number];

export const isEmailSenderAdapterKey = (value: string): value is EmailSenderAdapterKey =>
  (EMAIL_SENDER_ADAPTER_KEYS as readonly string[]).includes(value);

const text = (settings: Record<string, unknown>, name: string): string => {
  const value = settings[name];
  if (typeof value !== 'string' || value === '') {
    throw new Error(`Sender setting ${name} is missing`);
  }
  return value;
};

// Secrets come only from the connection's credential reference; settings hold non-secret values.
export const createEmailProviderForConnection = (
  connection: { adapterKey: string; credentialRef: string | null; settings: Record<string, unknown> },
  environment: Record<string, string | undefined> = process.env,
  fetchImpl?: FetchLike,
): EmailProvider => {
  if (connection.credentialRef === null) {
    throw new Error('Sender has no credential reference');
  }
  const secret = resolveCredentialReference(connection.credentialRef, environment);
  const { settings } = connection;

  switch (connection.adapterKey) {
    case 'email-smtp':
      return createSmtpEmailProvider({
        host: text(settings, 'smtpHost'),
        port: Number(settings.smtpPort ?? 465),
        secure: settings.smtpSecure !== false,
        username: text(settings, 'username'),
        password: secret,
        allowInsecure: settings.allowInsecureForLocalTests === true,
      });
    case 'email-zeptomail':
      return createZeptoMailEmailProvider({ apiHost: text(settings, 'apiHost'), sendMailToken: secret, ...(typeof settings.bounceAddress === 'string' ? { bounceAddress: settings.bounceAddress } : {}) }, fetchImpl);
    case 'email-ses':
      return createSesEmailProvider({ region: text(settings, 'region'), configurationSet: text(settings, 'configurationSet'), credentials: { accessKeyId: text(settings, 'accessKeyId'), secretAccessKey: secret } }, fetchImpl);
    default:
      throw new Error(`Unknown email sender adapter ${connection.adapterKey}`);
  }
};
