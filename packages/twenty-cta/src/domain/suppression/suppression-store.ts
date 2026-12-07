import type { Pool, PoolClient } from 'pg';

import { withTenantTransaction } from '../../platform/database/tenant-transaction.js';
import { contactPointKey } from '../consent/contact-point-key.js';

export type SuppressionReason = 'unsubscribe' | 'hard_bounce' | 'complaint' | 'manual';

export const GLOBAL_SCOPE = 'global';
export const listScope = (listId: string) => `list:${listId}`;

export type AddSuppressionInput = {
  email: string;
  scope: string;
  reason: SuppressionReason;
  source: string;
  evidence?: Record<string, unknown>;
};

// Idempotent: the first suppression for an address and scope is kept as the evidence of record.
export const addSuppressionInTransaction = async (client: PoolClient, workspaceId: string, input: AddSuppressionInput): Promise<'added' | 'existing' | 'invalid'> => {
  const key = contactPointKey({ channel: 'email', email: input.email });

  if (key === undefined) {
    return 'invalid';
  }

  const { rowCount } = await client.query(
    `INSERT INTO cta.suppression (workspace_id, contact_point_key, scope, reason, source, evidence)
     VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING`,
    [workspaceId, key, input.scope, input.reason, input.source, input.evidence ?? {}],
  );

  return rowCount === 1 ? 'added' : 'existing';
};

export const addSuppression = (pool: Pool, workspaceId: string, input: AddSuppressionInput) =>
  withTenantTransaction(pool, workspaceId, (client) => addSuppressionInTransaction(client, workspaceId, input));

export type ActiveSuppression = { scope: string; reason: SuppressionReason; createdAt: Date };

// Hard bounces and complaints block every purpose; unsubscribes block marketing only.
export const findBlockingSuppression = async (
  client: PoolClient,
  email: string,
  { purpose, listId }: { purpose: 'transactional' | 'service' | 'marketing'; listId: string | undefined },
): Promise<ActiveSuppression | undefined> => {
  const key = contactPointKey({ channel: 'email', email });
  const scopes = [GLOBAL_SCOPE, ...(listId === undefined ? [] : [listScope(listId)])];
  const { rows } = await client.query<{ scope: string; reason: SuppressionReason; created_at: Date }>(
    `SELECT scope, reason, created_at FROM cta.suppression
     WHERE contact_point_key = $1 AND scope = ANY($2) ORDER BY created_at`,
    [key, scopes],
  );
  const blocking = rows.find((row) => row.reason !== 'unsubscribe' || purpose === 'marketing');

  return blocking === undefined ? undefined : { scope: blocking.scope, reason: blocking.reason, createdAt: blocking.created_at };
};

export const listSuppressions = (pool: Pool, workspaceId: string, email: string) =>
  withTenantTransaction(pool, workspaceId, async (client) => {
    const { rows } = await client.query<{ scope: string; reason: SuppressionReason }>(
      'SELECT scope, reason FROM cta.suppression WHERE contact_point_key = $1 ORDER BY scope',
      [contactPointKey({ channel: 'email', email })],
    );

    return rows;
  });
