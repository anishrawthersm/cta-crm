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
         (id, workspace_id, adapter_key, display_name, state, webhook_secret_ref)
       VALUES (coalesce($1::uuid, gen_random_uuid()), $2, $3, $4, $5, $6)
       RETURNING *`,
      [
        input.id ?? null,
        input.workspaceId,
        input.adapterKey,
        input.displayName,
        input.state,
        input.webhookSecretRef ?? null,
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
