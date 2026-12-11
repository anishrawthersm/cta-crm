import type { Pool } from 'pg';

import { withTenantTransaction } from '../../platform/database/tenant-transaction.js';
import { persistInboundReceipt } from '../../platform/inbound/receipt-store.js';
import type { Logger } from '../../platform/logging/logger.js';
import type { ImapSettings } from './imap-settings.js';
import { extractMessageId } from './message-id.js';
import { openReadOnlyImapSession, type OpenReadOnlyImapSession } from './read-only-imap-session.js';

type SyncCursor = { uidValidity: string; lastUid: number };

export type FolderSyncResult = {
  folder: string;
  accepted: number;
  duplicates: number;
  uidValidityReset: boolean;
  lastUid: number;
};

export type SyncImapConnectionInput = {
  pool: Pool;
  workspaceId: string;
  connectionId: string;
  settings: ImapSettings;
  password: string;
  logger: Logger;
  openSession?: OpenReadOnlyImapSession;
  now?: () => Date;
};

const readCursor = (pool: Pool, workspaceId: string, connectionId: string, folder: string) =>
  withTenantTransaction(pool, workspaceId, async (client) => {
    const { rows } = await client.query<{ uid_validity: string; last_uid: string }>(
      'SELECT uid_validity, last_uid FROM cta.sync_cursor WHERE connection_id = $1 AND resource = $2',
      [connectionId, folder],
    );
    const row = rows[0];

    return row === undefined ? undefined : ({ uidValidity: row.uid_validity, lastUid: Number(row.last_uid) } satisfies SyncCursor);
  });

const writeCursor = (
  pool: Pool,
  workspaceId: string,
  connectionId: string,
  folder: string,
  cursor: SyncCursor,
  reset: boolean,
) =>
  withTenantTransaction(pool, workspaceId, (client) =>
    client.query(
      `INSERT INTO cta.sync_cursor (workspace_id, connection_id, resource, uid_validity, last_uid, resets, last_synced_at)
       VALUES ($1, $2, $3, $4, $5, $6, now())
       ON CONFLICT (workspace_id, connection_id, resource) DO UPDATE
         SET uid_validity = EXCLUDED.uid_validity, last_uid = EXCLUDED.last_uid,
             resets = cta.sync_cursor.resets + EXCLUDED.resets, last_synced_at = now(), last_error = NULL`,
      [workspaceId, connectionId, folder, cursor.uidValidity, cursor.lastUid, reset ? 1 : 0],
    ),
  );

// The cursor moves only after the receipts it covers are committed; a crash in between
// re-reads those messages and the receipt dedupe absorbs them (spec §5.1).
export const syncImapConnection = async ({
  pool,
  workspaceId,
  connectionId,
  settings,
  password,
  logger,
  openSession = openReadOnlyImapSession,
  now = () => new Date(),
}: SyncImapConnectionInput): Promise<FolderSyncResult[]> => {
  const session = await openSession(settings, password);
  const results: FolderSyncResult[] = [];

  try {
    for (const folderName of settings.folders) {
      const cursor = await readCursor(pool, workspaceId, connectionId, folderName);
      const folder = await session.openFolder(folderName);

      try {
        const uidValidityReset = cursor !== undefined && cursor.uidValidity !== folder.uidValidity;
        const startUid = cursor !== undefined && !uidValidityReset ? cursor.lastUid : 0;
        const result: FolderSyncResult = { folder: folderName, accepted: 0, duplicates: 0, uidValidityReset, lastUid: startUid };

        if (uidValidityReset) {
          logger.warn('UIDVALIDITY changed; rebuilding folder from the start', { workspaceId, connectionId, folder: folderName });
        }

        for await (const message of folder.messages(startUid + 1, settings.maxMessagesPerRun)) {
          const messageId = extractMessageId(message.source);
          const receipt = await persistInboundReceipt(pool, {
            workspaceId,
            connectionId,
            dedupeKey: messageId === undefined ? `uid:${folderName}:${folder.uidValidity}:${message.uid}` : `message-id:${messageId}`,
            dedupeBasis: 'provider_event_id',
            providerEventType: 'email.message',
            providerTime: message.internalDate,
            receivedAt: now(),
            contentType: 'message/rfc822',
            rawBody: message.source,
          });

          result[receipt.outcome === 'accepted' ? 'accepted' : 'duplicates'] += 1;
          result.lastUid = Math.max(result.lastUid, message.uid);
        }

        await writeCursor(pool, workspaceId, connectionId, folderName, { uidValidity: folder.uidValidity, lastUid: result.lastUid }, uidValidityReset);
        results.push(result);
      } finally {
        folder.release();
      }
    }
  } finally {
    await session.close();
  }

  return results;
};
