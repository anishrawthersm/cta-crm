import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ImapFlow } from 'imapflow';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { emailWithoutMessageId, htmlOnlyEmail, plainEnquiryEmail } from '../../connectors/imap/__tests__/email-fixtures.js';
import { parseImapSettings } from '../../connectors/imap/imap-settings.js';
import { openReadOnlyImapSession } from '../../connectors/imap/read-only-imap-session.js';
import { collectFromEmlDirectory, collectFromImap, WITHHELD_TEXT } from '../collect-review-sample.js';

const IMAP_HOST = process.env.CTA_TEST_IMAP_HOST ?? '127.0.0.1';
const IMAP_PORT = Number(process.env.CTA_TEST_IMAP_PORT ?? 3143);
const PASSWORD = 'synthetic-imap-password';

const excludedPartyEmail = Buffer.from(
  ['From: Someone <someone@example.com>', 'To: mail@cta.example', 'Subject: About S.A. Rawther Spices dues', 'MIME-Version: 1.0', 'Content-Type: text/plain', '', 'Details inside.', ''].join('\r\n'),
);

let username: string;

const withAdminClient = async <TResult>(callback: (client: ImapFlow) => Promise<TResult>) => {
  const client = new ImapFlow({ host: IMAP_HOST, port: IMAP_PORT, secure: false, auth: { user: username, pass: PASSWORD }, logger: false });
  await client.connect();
  try {
    return await callback(client);
  } finally {
    await client.logout().catch(() => client.close());
  }
};

describe('collecting the enquiry review sample', () => {
  let directory: string;

  beforeAll(async () => {
    username = `review-${Date.now()}@cta.example`;
    await withAdminClient(async (client) => {
      for (const message of [plainEnquiryEmail, htmlOnlyEmail, emailWithoutMessageId, excludedPartyEmail]) await client.append('INBOX', message);
    });
    directory = await mkdtemp(join(tmpdir(), 'cta-review-'));
    await writeFile(join(directory, '01.eml'), plainEnquiryEmail);
    await writeFile(join(directory, '02.eml'), excludedPartyEmail);
    await writeFile(join(directory, 'notes.txt'), 'not an email');
  });

  afterAll(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('takes the most recent messages read-only and leaves every flag unchanged', async () => {
    const settings = parseImapSettings({ host: IMAP_HOST, port: IMAP_PORT, secure: false, username });
    const cases = await collectFromImap({ openSession: openReadOnlyImapSession, settings, password: PASSWORD, limit: 3 });

    expect(cases.map((reviewCase) => reviewCase.id)).toEqual(['review-001', 'review-002', 'review-003']);
    expect(cases[0]?.subject).toBe('Buy lead: Ashwagandha root powder');
    expect(cases[2]).toMatchObject({ fromAddress: '', subject: '', text: WITHHELD_TEXT, withheld: 'excluded_party' });

    const flags = await withAdminClient(async (client) => {
      const lock = await client.getMailboxLock('INBOX');
      try {
        const seen: string[][] = [];
        for await (const message of client.fetch('1:*', { flags: true })) seen.push([...(message.flags ?? [])]);
        return seen;
      } finally {
        lock.release();
      }
    });

    expect(flags).toHaveLength(4);
    expect(flags.every((messageFlags) => !messageFlags.includes('\\Seen'))).toBe(true);
  });

  it('reads exported .eml files and withholds excluded-party mail', async () => {
    const cases = await collectFromEmlDirectory(directory, 50);

    expect(cases).toHaveLength(2);
    expect(cases[0]).toMatchObject({ id: 'review-001', fromAddress: 'lena@example.com', subject: 'Enquiry: Bacopa extract 20% - 500 kg CIF Hamburg' });
    expect(cases[0]?.text).toContain('500 kg Bacopa');
    expect(cases[1]).toMatchObject({ text: WITHHELD_TEXT, withheld: 'excluded_party' });
    expect(JSON.stringify(cases[1])).not.toMatch(/rawther/i);
  });
});
