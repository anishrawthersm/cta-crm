import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { simpleParser } from 'mailparser';

import type { ImapSettings } from '../connectors/imap/imap-settings.js';
import type { OpenReadOnlyImapSession } from '../connectors/imap/read-only-imap-session.js';
import { mentionsExcludedParty } from '../domain/excluded-parties.js';

// One email in the review sample, in the shape the eval datasets use (minus `expected`).
export type ReviewCase = {
  id: string;
  fromAddress: string;
  subject: string;
  text: string;
  receivedAt: string | null;
  // Excluded-party mail keeps only this marker: no sender, subject or body leaves the mailbox.
  withheld?: 'excluded_party';
};

export const REVIEW_TEXT_LIMIT = 4_000;
export const WITHHELD_TEXT = '[withheld: excluded party, escalate to Anish]';

const toReviewCase = async (index: number, source: Buffer, fallbackDate: Date | undefined): Promise<ReviewCase> => {
  const parsed = await simpleParser(source, { skipImageLinks: true, skipTextToHtml: true });
  const id = `review-${String(index + 1).padStart(3, '0')}`;
  const fromAddress = parsed.from?.value[0]?.address?.toLowerCase() ?? '';
  const subject = parsed.subject ?? '';
  const text = (parsed.text ?? '').replace(/\s*\[(?:https?|cid):[^\]\s]+\]/g, '').trim();
  const receivedAt = (parsed.date ?? fallbackDate)?.toISOString() ?? null;

  if (mentionsExcludedParty([fromAddress, parsed.from?.value[0]?.name, subject, text])) {
    return { id, fromAddress: '', subject: '', text: WITHHELD_TEXT, receivedAt, withheld: 'excluded_party' };
  }

  return { id, fromAddress, subject, text: text.slice(0, REVIEW_TEXT_LIMIT), receivedAt };
};

// Reads .eml files exported from Zoho Mail ("Export as EML"), oldest file name first.
export const collectFromEmlDirectory = async (directory: string, limit: number): Promise<ReviewCase[]> => {
  const files = (await readdir(directory)).filter((name) => name.toLowerCase().endsWith('.eml')).sort().slice(0, limit);

  return Promise.all(files.map(async (name, index) => toReviewCase(index, await readFile(join(directory, name)), undefined)));
};

// Takes about the `limit` most recent messages of one folder, read-only (EXAMINE, BODY.PEEK):
// nothing on the server changes, so mail@ keeps forwarding to Stingo CRM untouched.
export const collectFromImap = async ({
  openSession,
  settings,
  password,
  folder = 'INBOX',
  limit,
}: {
  openSession: OpenReadOnlyImapSession;
  settings: ImapSettings;
  password: string;
  folder?: string;
  limit: number;
}): Promise<ReviewCase[]> => {
  const session = await openSession(settings, password);

  try {
    const mailbox = await session.openFolder(folder);

    try {
      // UIDs can have gaps, so look a little further back and keep the last `limit`.
      const fromUid = Math.max(1, mailbox.uidNext - limit * 3);
      const messages = [];

      for await (const message of mailbox.messages(fromUid, limit * 3)) messages.push(message);

      const recent = messages.sort((left, right) => left.uid - right.uid).slice(-limit);

      return Promise.all(recent.map((message, index) => toReviewCase(index, message.source, message.internalDate)));
    } finally {
      mailbox.release();
    }
  } finally {
    await session.close();
  }
};
