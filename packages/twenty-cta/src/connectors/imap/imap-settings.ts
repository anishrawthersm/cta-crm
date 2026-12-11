import { z } from 'zod';

// Zoho runs separate data centres: .com mailboxes on imap.zoho.com, .co.in on imap.zoho.in.
export const ZOHO_IMAP_HOSTS = { com: 'imap.zoho.com', in: 'imap.zoho.in' } as const;

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

export const imapSettingsSchema = z
  .object({
    host: z.string().min(1),
    port: z.number().int().positive().default(993),
    secure: z.boolean().default(true),
    username: z.string().min(1),
    folders: z.array(z.string().min(1)).min(1).default(['INBOX']),
    maxMessagesPerRun: z.number().int().positive().max(1000).default(200),
  })
  .refine((settings) => settings.secure || LOCAL_HOSTS.has(settings.host), {
    message: 'Plain-text IMAP is only allowed against a local test server',
    path: ['secure'],
  });

export type ImapSettings = z.infer<typeof imapSettingsSchema>;

export const parseImapSettings = (value: unknown): ImapSettings => imapSettingsSchema.parse(value);
