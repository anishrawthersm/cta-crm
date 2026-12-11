import nodemailer from 'nodemailer';

import type { ProviderSubmission } from '../../contracts/channel-adapter.type.js';
import { submissionFromNetworkError, type EmailProvider } from './email-provider.type.js';

export type SmtpProviderSettings = {
  host: string;
  port: number;
  // true = implicit TLS (465); false = STARTTLS, which is then required unless allowInsecure.
  secure: boolean;
  username: string;
  password: string;
  allowInsecure?: boolean;
};

const submissionFromSmtpError = (error: unknown): ProviderSubmission => {
  const { responseCode, code, command } = error as { responseCode?: number; code?: string; command?: string };

  if (code === 'EAUTH') return { outcome: 'definitively_rejected', providerCode: 'smtp_auth_failed' };
  // Failing while connecting or greeting means the server never received the message.
  if (command === 'CONN' || command === 'GREETING') return { outcome: 'retryable', providerCode: code ?? 'smtp_connect_failed' };
  if (typeof responseCode === 'number' && responseCode >= 500) return { outcome: 'definitively_rejected', providerCode: `smtp_${responseCode}` };
  if (typeof responseCode === 'number' && responseCode >= 400) return { outcome: 'retryable', providerCode: `smtp_${responseCode}` };

  return submissionFromNetworkError(error);
};

// Zoho Mail submission (smtp.zoho.in / smtp.zoho.com, 465 or 587) for info@ and sales@.
// SMTP acceptance is recorded as provider_accepted, never as delivered (spec §6.3).
export const createSmtpEmailProvider = (settings: SmtpProviderSettings): EmailProvider => {
  const transport = nodemailer.createTransport({
    host: settings.host,
    port: settings.port,
    secure: settings.secure,
    requireTLS: !settings.secure && settings.allowInsecure !== true,
    ignoreTLS: settings.allowInsecure === true && !settings.secure,
    auth: { user: settings.username, pass: settings.password },
    connectionTimeout: 15_000,
    socketTimeout: 30_000,
  });

  return {
    key: 'smtp',
    kind: 'mailbox',
    feedbackAdapterKey: undefined,
    send: async (message) => {
      try {
        const info = await transport.sendMail({
          from: message.from.name === undefined ? message.from.address : { name: message.from.name, address: message.from.address },
          to: message.to,
          ...(message.replyTo === undefined ? {} : { replyTo: message.replyTo }),
          subject: message.subject,
          text: message.text,
          headers: { ...message.headers, 'X-CTA-Send-Id': message.logicalSendId },
        });

        return info.rejected.length > 0
          ? { outcome: 'definitively_rejected', providerCode: 'smtp_recipient_rejected' }
          : { outcome: 'provider_accepted', providerMessageId: info.messageId };
      } catch (error) {
        return submissionFromSmtpError(error);
      }
    },
  };
};
