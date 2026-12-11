import type { Pool } from 'pg';

import type { ConnectionState } from '../../contracts/connection-state.js';
import { withRoutingTransaction, withTenantTransaction } from '../database/tenant-transaction.js';

export type ChannelConnection = {
  id: string;
  workspaceId: string;
  adapterKey: string;
  displayName: string;
  state: ConnectionState;
  webhookSecretRef: string | null;
  liveSendEnabled: boolean;
  version: number;
};

type ChannelConnectionRow = {
  id: string;
  workspace_id: string;
  adapter_key: string;
  display_name: string;
  state: ConnectionState;
  webhook_secret_ref: string | null;
  live_send_enabled: boolean;
  version: number;
};

const toChannelConnection = (row: ChannelConnectionRow): ChannelConnection => ({
  id: row.id,
  workspaceId: row.workspace_id,
  adapterKey: row.adapter_key,
  displayName: row.display_name,
  state: row.state,
  webhookSecretRef: row.webhook_secret_ref,
  liveSendEnabled: row.live_send_enabled,
  version: row.version,
});

export type CreateChannelConnectionInput = {
  workspaceId: string;
  adapterKey: string;
  displayName: string;
  state: ConnectionState;
  webhookSecretRef?: string;
  credentialRef?: string;
  settings?: Record<string, unknown>;
  id?: string;
};

// Live sends always start disabled; enabling them is a separate audited action (spec §5.1).
export const createChannelConnection = (
  pool: Pool,
  input: CreateChannelConnectionInput,
): Promise<ChannelConnection> =>
  withTenantTransaction(pool, input.workspaceId, async (client) => {
    const { rows } = await client.query<ChannelConnectionRow>(
      `INSERT INTO cta.channel_connection
         (id, workspace_id, adapter_key, display_name, state, webhook_secret_ref, credential_ref, settings)
       VALUES (coalesce($1::uuid, gen_random_uuid()), $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [
        input.id ?? null,
        input.workspaceId,
        input.adapterKey,
        input.displayName,
        input.state,
        input.webhookSecretRef ?? null,
        input.credentialRef ?? null,
        input.settings ?? {},
      ],
    );

    return toChannelConnection(rows[0] as ChannelConnectionRow);
  });

export type IngressConnection = {
  connectionId: string;
  workspaceId: string;
  adapterKey: string;
  state: ConnectionState;
  webhookSecretRef: string | null;
};

// Resolves the owning tenant from the connection ID alone, never from tenant hints in the request.
export const resolveIngressConnection = (
  pool: Pool,
  connectionId: string,
): Promise<IngressConnection | undefined> =>
  withRoutingTransaction(pool, async (client) => {
    const { rows } = await client.query<{
      workspace_id: string;
      adapter_key: string;
      state: ConnectionState;
      webhook_secret_ref: string | null;
    }>('SELECT * FROM cta.resolve_ingress_connection($1)', [connectionId]);
    const row = rows[0];

    return row === undefined
      ? undefined
      : {
          connectionId,
          workspaceId: row.workspace_id,
          adapterKey: row.adapter_key,
          state: row.state,
          webhookSecretRef: row.webhook_secret_ref,
        };
  });

export const listWorkspacesWithPendingWork = (pool: Pool): Promise<string[]> =>
  withRoutingTransaction(pool, async (client) => {
    const { rows } = await client.query<{ workspace_id: string }>(
      'SELECT workspace_id FROM cta.list_workspaces_with_pending_work()',
    );

    return rows.map((row) => row.workspace_id);
  });

export type SyncConnection = {
  workspaceId: string;
  connectionId: string;
  credentialRef: string | null;
  settings: Record<string, unknown>;
};

export const listConnectionsToSync = (pool: Pool, adapterKey: string): Promise<{ workspaceId: string; connectionId: string }[]> =>
  withRoutingTransaction(pool, async (client) => {
    const { rows } = await client.query<{ workspace_id: string; connection_id: string }>(
      'SELECT workspace_id, connection_id FROM cta.list_connections_to_sync($1)',
      [adapterKey],
    );

    return rows.map((row) => ({ workspaceId: row.workspace_id, connectionId: row.connection_id }));
  });

export const loadSyncConnection = (pool: Pool, workspaceId: string, connectionId: string): Promise<SyncConnection | undefined> =>
  withTenantTransaction(pool, workspaceId, async (client) => {
    const { rows } = await client.query<{ credential_ref: string | null; settings: Record<string, unknown> }>(
      'SELECT credential_ref, settings FROM cta.channel_connection WHERE id = $1 AND deleted_at IS NULL',
      [connectionId],
    );
    const row = rows[0];

    return row === undefined ? undefined : { workspaceId, connectionId, credentialRef: row.credential_ref, settings: row.settings };
  });

export const recordSyncError = (pool: Pool, workspaceId: string, connectionId: string, message: string) =>
  withTenantTransaction(pool, workspaceId, (client) =>
    client.query(
      "UPDATE cta.channel_connection SET state = 'degraded', updated_at = now() WHERE id = $1 AND state = 'connected'",
      [connectionId],
    ).then(() =>
      client.query('UPDATE cta.sync_cursor SET last_error = $2 WHERE connection_id = $1', [connectionId, message.slice(0, 2000)]),
    ),
  );
