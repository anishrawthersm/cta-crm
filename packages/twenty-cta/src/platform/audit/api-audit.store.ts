import type { Pool } from 'pg';
import { z } from 'zod';

import { withTenantTransaction } from '../database/tenant-transaction.js';

export type AuditEntry = {
  correlationId: string;
  principal: string;
  keyId: string | null;
  action: string;
  method: string;
  path: string;
  targetId: string | null;
  status: number;
  code: string | null;
};

export const auditOutcome = (status: number): 'ok' | 'refused' | 'failed' => (status >= 500 ? 'failed' : status >= 400 ? 'refused' : 'ok');

export const writeAuditEntry = (pool: Pool, workspaceId: string, entry: AuditEntry) =>
  withTenantTransaction(pool, workspaceId, (client) =>
    client.query(
      `INSERT INTO cta.api_audit (workspace_id, correlation_id, principal, key_id, action, method, path, target_id, status, outcome, code)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [workspaceId, entry.correlationId, entry.principal, entry.keyId, entry.action, entry.method, entry.path.slice(0, 300), entry.targetId, entry.status, auditOutcome(entry.status), entry.code],
    ),
  );

export const auditQuerySchema = z.object({
  key: z.string().min(1).max(100).optional(),
  action: z.string().min(1).max(100).optional(),
  outcome: z.enum(['ok', 'refused', 'failed']).optional(),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().regex(/^\d{1,18}$/).optional(),
});

export type AuditQuery = z.infer<typeof auditQuerySchema>;

type AuditRow = {
  id: string; occurred_at: Date; correlation_id: string; principal: string; key_id: string | null; action: string;
  method: string; path: string; target_id: string | null; status: number; outcome: string; code: string | null;
};

// Newest first; the cursor is the last row id seen, so pages stay stable while rows are added.
export const listAuditEntries = (pool: Pool, workspaceId: string, query: AuditQuery) =>
  withTenantTransaction(pool, workspaceId, async (client) => {
    const conditions: string[] = [];
    const values: unknown[] = [];
    const add = (sql: string, value: unknown) => {
      values.push(value);
      conditions.push(sql.replace('?', `$${values.length}`));
    };
    if (query.key !== undefined) {
      if (z.uuid().safeParse(query.key).success) add('key_id = ?::uuid', query.key);
      else add('principal = ?', query.key);
    }
    if (query.action !== undefined) add('action = ?', query.action);
    if (query.outcome !== undefined) add('outcome = ?', query.outcome);
    if (query.from !== undefined) add('occurred_at >= ?', query.from);
    if (query.to !== undefined) add('occurred_at < ?', query.to);
    if (query.cursor !== undefined) add('id < ?::bigint', query.cursor);
    values.push(query.limit + 1);

    const { rows } = await client.query<AuditRow>(
      `SELECT * FROM cta.api_audit ${conditions.length === 0 ? '' : `WHERE ${conditions.join(' AND ')}`} ORDER BY id DESC LIMIT $${values.length}`,
      values,
    );
    const page = rows.slice(0, query.limit);
    return {
      items: page.map((row) => ({
        id: row.id, occurredAt: row.occurred_at.toISOString(), correlationId: row.correlation_id, principal: row.principal, keyId: row.key_id,
        action: row.action, method: row.method, path: row.path, targetId: row.target_id, status: row.status, outcome: row.outcome, code: row.code,
      })),
      nextCursor: rows.length > query.limit ? (page.at(-1) as AuditRow).id : null,
    };
  });
