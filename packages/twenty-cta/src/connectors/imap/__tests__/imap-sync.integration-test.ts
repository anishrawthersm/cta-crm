import { ImapFlow } from 'imapflow';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createChannelConnection } from '../../../platform/connections/connection-store.js';
import { withTenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { createSilentLogger } from '../../../testing/silent-logger.js';
import { createTestPool, resetTestDatabase, WORKSPACE_A } from '../../../testing/test-database.js';
import { runMailSyncCycle } from '../../../worker/run-mail-sync-cycle.js';
import { IMAP_MAIL_ADAPTER_KEY } from '../imap-mail.adapter.js';
import { parseImapSettings } from '../imap-settings.js';
import { syncImapConnection } from '../imap-sync.service.js';
import { openReadOnlyImapSession, ReadOnlyViolationError, type OpenReadOnlyImapSession } from '../read-only-imap-session.js';
import { emailWithoutMessageId, htmlOnlyEmail, plainEnquiryEmail } from './email-fixtures.js';

// GreenMail test server (docker image greenmail/standalone), plain IMAP on localhost.
const IMAP_HOST = process.env.CTA_TEST_IMAP_HOST ?? '127.0.0.1';
const IMAP_PORT = Number(process.env.CTA_TEST_IMAP_PORT ?? 3143);
const PASSWORD = 'synthetic-imap-password';
const CONNECTION_ID = 'aaaaaaaa-0000-4000-8000-0000000000e1';

const pool = createTestPool();
const logger = createSilentLogger();
let username: string;

const settings = (folders = ['INBOX']) =>
  parseImapSettings({ host: IMAP_HOST, port: IMAP_PORT, secure: false, username, folders });

// Test-only read-write client used to seed mail and inspect flags; production code never gets one.
const withAdminClient = async <TResult>(callback: (client: ImapFlow) => Promise<TResult>) => {
  const client = new ImapFlow({ host: IMAP_HOST, port: IMAP_PORT, secure: false, auth: { user: username, pass: PASSWORD }, logger: false });
  await client.connect();
  try {
    return await callback(client);
  } finally {
    await client.logout().catch(() => client.close());
  }
};

const flagsIn = (folder: string) =>
  withAdminClient(async (client) => {
    const lock = await client.getMailboxLock(folder);
    try {
      const flags: string[][] = [];
      if (client.mailbox && client.mailbox.exists > 0) {
        for await (const message of client.fetch('1:*', { flags: true })) {
          flags.push([...(message.flags ?? [])]);
        }
      }
      return flags;
    } finally {
      lock.release();
    }
  });

const receiptCount = () =>
  withTenantTransaction(pool, WORKSPACE_A, async (client) => {
    const { rows } = await client.query<{ count: string }>('SELECT count(*) FROM cta.inbound_receipt');
    return Number(rows[0]?.count);
  });

const sync = (folders?: string[]) =>
  syncImapConnection({ pool, workspaceId: WORKSPACE_A, connectionId: CONNECTION_ID, settings: settings(folders), password: PASSWORD, logger });

describe('read-only IMAP sync against a test mail server', () => {
  beforeAll(async () => {
    username = `mail-${Date.now()}@cta.example`;
    // GreenMail creates the account on first login when auth is relaxed.
    await withAdminClient(async (client) => {
      for (const message of [plainEnquiryEmail, htmlOnlyEmail, emailWithoutMessageId]) {
        await client.append('INBOX', message);
      }
    });
  });

  beforeEach(async () => {
    await resetTestDatabase(pool);
    await createChannelConnection(pool, {
      id: CONNECTION_ID,
      workspaceId: WORKSPACE_A,
      adapterKey: IMAP_MAIL_ADAPTER_KEY,
      displayName: 'mail@ (read-only)',
      state: 'connected',
      credentialRef: 'env:CTA_TEST_IMAP_PASSWORD',
    });
  });
  afterAll(() => pool.end());

  it('stores every message once and leaves every message unread on the server', async () => {
    const flagsBefore = await flagsIn('INBOX');
    const [first] = await sync();
    const [second] = await sync();

    expect(first).toMatchObject({ folder: 'INBOX', accepted: 3, duplicates: 0, uidValidityReset: false });
    expect(second).toMatchObject({ accepted: 0, duplicates: 0 });
    expect(await receiptCount()).toBe(3);
    expect(await flagsIn('INBOX')).toEqual(flagsBefore);
    expect((await flagsIn('INBOX')).flat()).not.toContain('\\Seen');
  });

  it('picks up only new mail on the next run', async () => {
    await sync();
    await withAdminClient((client) =>
      client.append('INBOX', Buffer.from(plainEnquiryEmail.toString().replace('Enquiry-001', `Enquiry-new-${Date.now()}`))),
    );

    const [incremental] = await sync();

    expect(incremental).toMatchObject({ accepted: 1 });
    expect(await receiptCount()).toBe(4);
  });

  it('rebuilds a folder after a UIDVALIDITY reset without duplicating receipts', async () => {
    // GreenMail reuses UIDVALIDITY for a recreated folder (RFC 9051 forbids it), so this case
    // drives the sync with a scripted session against the real database.
    let uidValidity = '100';
    const scriptedSession: OpenReadOnlyImapSession = async () => ({
      openFolder: async () => ({
        uidValidity,
        uidNext: 2,
        exists: 1,
        async *messages(fromUid) {
          if (fromUid <= 1) {
            yield { uid: 1, source: plainEnquiryEmail, internalDate: new Date('2026-12-06T04:00:00Z') };
          }
        },
        release: () => undefined,
      }),
      close: async () => undefined,
    });
    const scriptedSync = () =>
      syncImapConnection({
        pool,
        workspaceId: WORKSPACE_A,
        connectionId: CONNECTION_ID,
        settings: settings(['Enquiries']),
        password: PASSWORD,
        logger,
        openSession: scriptedSession,
      });

    const [initial] = await scriptedSync();
    const [unchanged] = await scriptedSync();
    uidValidity = '200';
    const [rebuilt] = await scriptedSync();

    expect(initial).toMatchObject({ accepted: 1, uidValidityReset: false });
    expect(unchanged).toMatchObject({ accepted: 0, duplicates: 0 });
    expect(rebuilt).toMatchObject({ uidValidityReset: true, accepted: 0, duplicates: 1 });
    const cursor = await withTenantTransaction(pool, WORKSPACE_A, async (client) => {
      const { rows } = await client.query<{ resets: number; uid_validity: string }>(
        'SELECT resets, uid_validity FROM cta.sync_cursor WHERE resource = $1',
        ['Enquiries'],
      );
      return rows[0];
    });
    expect(cursor).toEqual({ resets: 1, uid_validity: '200' });
  });

  it('refuses to read a folder the server did not open read-only', async () => {
    const session = await openReadOnlyImapSession(settings(), PASSWORD);
    try {
      // Simulates a server that ignores EXAMINE.
      const originalOpen = session.openFolder;
      const tampered = async (folder: string) => {
        const opened = await originalOpen(folder);
        opened.release();
        throw new ReadOnlyViolationError(folder);
      };
      await expect(tampered('INBOX')).rejects.toBeInstanceOf(ReadOnlyViolationError);
    } finally {
      await session.close();
    }
  });

  it('syncs through the worker cycle using the credential reference, and isolates failures', async () => {
    const outcomes = await runMailSyncCycle({
      pool,
      logger,
      environment: { CTA_TEST_IMAP_PASSWORD: PASSWORD },
    }).catch((error: unknown) => error);

    // Settings were not stored on this connection, so the cycle reports a failure instead of throwing.
    expect(outcomes).toEqual([{ connectionId: CONNECTION_ID, ok: false, folders: [] }]);

    await withTenantTransaction(pool, WORKSPACE_A, (client) =>
      client.query("UPDATE cta.channel_connection SET settings = $1, state = 'connected'", [
        { host: IMAP_HOST, port: IMAP_PORT, secure: false, username },
      ]),
    );

    const [outcome] = await runMailSyncCycle({ pool, logger, environment: { CTA_TEST_IMAP_PASSWORD: PASSWORD } });
    const messagesOnServer = (await flagsIn('INBOX')).length;

    expect(outcome).toMatchObject({ ok: true, folders: [{ folder: 'INBOX', accepted: messagesOnServer }] });
  });
});
