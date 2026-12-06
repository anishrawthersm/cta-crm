import { ImapFlow } from 'imapflow';

import type { ImapSettings } from './imap-settings.js';

export class ReadOnlyViolationError extends Error {
  constructor(readonly folder: string) {
    super(`IMAP server did not open ${folder} read-only; refusing to read it`);
    this.name = 'ReadOnlyViolationError';
  }
}

export type ImapMessage = { uid: number; source: Buffer; internalDate: Date | undefined };

export type ReadOnlyFolder = {
  uidValidity: string;
  uidNext: number;
  exists: number;
  messages(fromUid: number, limit: number): AsyncIterable<ImapMessage>;
  release(): void;
};

export type ReadOnlyImapSession = {
  openFolder(folder: string): Promise<ReadOnlyFolder>;
  close(): Promise<void>;
};

export type OpenReadOnlyImapSession = (settings: ImapSettings, password: string) => Promise<ReadOnlyImapSession>;

// The only IMAP surface CTA code gets. Folders open with EXAMINE, so the server itself refuses
// flag, move and delete changes; fetches use BODY.PEEK. mail@ forwards to Stingo CRM and must
// never be marked read, moved, labelled or deleted (INSTRUCTIONS.md §5).
export const openReadOnlyImapSession: OpenReadOnlyImapSession = async (settings, password) => {
  const client = new ImapFlow({
    host: settings.host,
    port: settings.port,
    secure: settings.secure,
    auth: { user: settings.username, pass: password },
    logger: false,
    disableAutoIdle: true,
    tls: { rejectUnauthorized: true },
  });

  await client.connect();

  return {
    openFolder: async (folder) => {
      const lock = await client.getMailboxLock(folder, { readOnly: true });
      const mailbox = client.mailbox;

      if (mailbox === false || mailbox.readOnly !== true) {
        lock.release();
        throw new ReadOnlyViolationError(folder);
      }

      return {
        uidValidity: mailbox.uidValidity.toString(),
        uidNext: mailbox.uidNext,
        exists: mailbox.exists,
        async *messages(fromUid, limit) {
          if (mailbox.exists === 0) {
            return;
          }
          // "N:*" also matches the highest UID when N is above it, so filter explicitly.
          const uids = ((await client.search({ uid: `${fromUid}:*` }, { uid: true })) || [])
            .filter((uid) => uid >= fromUid)
            .sort((left, right) => left - right)
            .slice(0, limit);

          if (uids.length === 0) {
            return;
          }

          for await (const message of client.fetch(uids.join(','), { uid: true, source: true, internalDate: true }, { uid: true })) {
            if (message.source !== undefined) {
              yield {
                uid: message.uid,
                source: message.source,
                internalDate: message.internalDate === undefined ? undefined : new Date(message.internalDate),
              };
            }
          }
        },
        release: () => lock.release(),
      };
    },
    close: async () => {
      await client.logout().catch(() => client.close());
    },
  };
};
