import type { Pool } from 'pg';

import { IMAP_MAIL_ADAPTER_KEY } from '../connectors/imap/imap-mail.adapter.js';
import { parseImapSettings } from '../connectors/imap/imap-settings.js';
import { syncImapConnection, type FolderSyncResult } from '../connectors/imap/imap-sync.service.js';
import type { OpenReadOnlyImapSession } from '../connectors/imap/read-only-imap-session.js';
import { listConnectionsToSync, loadSyncConnection, recordSyncError } from '../platform/connections/connection-store.js';
import { resolveCredentialReference } from '../platform/credentials/credential-reference.js';
import type { Logger } from '../platform/logging/logger.js';

export type MailSyncCycleOptions = {
  pool: Pool;
  logger: Logger;
  environment?: Record<string, string | undefined>;
  openSession?: OpenReadOnlyImapSession;
};

export type MailSyncOutcome = { connectionId: string; ok: boolean; folders: FolderSyncResult[] };

// One connection failing (bad password, server down) never stops the others.
export const runMailSyncCycle = async ({
  pool,
  logger,
  environment = process.env,
  openSession,
}: MailSyncCycleOptions): Promise<MailSyncOutcome[]> => {
  const outcomes: MailSyncOutcome[] = [];

  for (const { workspaceId, connectionId } of await listConnectionsToSync(pool, IMAP_MAIL_ADAPTER_KEY)) {
    const connectionLogger = logger.child({ workspaceId, connectionId });

    try {
      const connection = await loadSyncConnection(pool, workspaceId, connectionId);

      if (connection === undefined || connection.credentialRef === null) {
        throw new Error('Connection has no credential reference');
      }

      const folders = await syncImapConnection({
        pool,
        workspaceId,
        connectionId,
        settings: parseImapSettings(connection.settings),
        password: resolveCredentialReference(connection.credentialRef, environment),
        logger: connectionLogger,
        ...(openSession === undefined ? {} : { openSession }),
      });

      connectionLogger.info('Mail sync complete', { folders });
      outcomes.push({ connectionId, ok: true, folders });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);

      connectionLogger.error('Mail sync failed', { error: message });
      await recordSyncError(pool, workspaceId, connectionId, message).catch(() => undefined);
      outcomes.push({ connectionId, ok: false, folders: [] });
    }
  }

  return outcomes;
};
