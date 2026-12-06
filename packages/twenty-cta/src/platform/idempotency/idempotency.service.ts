import { createHash } from 'node:crypto';

import type { Pool, PoolClient } from 'pg';

import { withTenantTransaction } from '../database/tenant-transaction.js';

export class IdempotencyKeyConflictError extends Error {
  constructor() {
    super('Idempotency key was already used with a different request');
    this.name = 'IdempotencyKeyConflictError';
  }
}

export type IdempotentResponse = { status: number; body: Record<string, unknown> };

export type ExecuteIdempotentInput = {
  pool: Pool;
  workspaceId: string;
  principal: string;
  operation: string;
  idempotencyKey: string;
  request: unknown;
  handler: (client: PoolClient) => Promise<IdempotentResponse>;
  retentionHours?: number;
};

export type ExecuteIdempotentResult = IdempotentResponse & { replayed: boolean };

const canonicalJson = (value: unknown): string => {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(',')}]`;
  }
  if (value !== null && typeof value === 'object') {
    return `{${Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, nestedValue]) => `${JSON.stringify(key)}:${canonicalJson(nestedValue)}`)
      .join(',')}}`;
  }

  return JSON.stringify(value) ?? 'null';
};

export const hashIdempotentRequest = (request: unknown): string =>
  createHash('sha256').update(canonicalJson(request)).digest('hex');

// Spec §4: the key binds tenant, principal, operation and request hash. The handler runs in
// the same transaction as the key claim, so a concurrent duplicate waits and then replays.
export const executeIdempotent = ({
  pool,
  workspaceId,
  principal,
  operation,
  idempotencyKey,
  request,
  handler,
  retentionHours = 24,
}: ExecuteIdempotentInput): Promise<ExecuteIdempotentResult> =>
  withTenantTransaction(pool, workspaceId, async (client) => {
    const requestHash = hashIdempotentRequest(request);
    const keyParameters = [workspaceId, principal, operation, idempotencyKey];

    await client.query(
      `DELETE FROM cta.idempotency_record
       WHERE workspace_id = $1 AND principal = $2 AND operation = $3
         AND idempotency_key = $4 AND expires_at <= now()`,
      keyParameters,
    );

    const { rows: claimed } = await client.query(
      `INSERT INTO cta.idempotency_record
         (workspace_id, principal, operation, idempotency_key, request_hash,
          response_status, response_body, expires_at)
       VALUES ($1, $2, $3, $4, $5, 0, '{}'::jsonb, now() + make_interval(hours => $6))
       ON CONFLICT DO NOTHING
       RETURNING request_hash`,
      [...keyParameters, requestHash, retentionHours],
    );

    if (claimed.length === 0) {
      const { rows } = await client.query<{
        request_hash: string;
        response_status: number;
        response_body: Record<string, unknown>;
      }>(
        `SELECT request_hash, response_status, response_body FROM cta.idempotency_record
         WHERE workspace_id = $1 AND principal = $2 AND operation = $3 AND idempotency_key = $4`,
        keyParameters,
      );
      const existing = rows[0];

      if (existing === undefined || existing.request_hash !== requestHash) {
        throw new IdempotencyKeyConflictError();
      }

      return {
        status: existing.response_status,
        body: existing.response_body,
        replayed: true,
      };
    }

    const response = await handler(client);

    await client.query(
      `UPDATE cta.idempotency_record SET response_status = $5, response_body = $6
       WHERE workspace_id = $1 AND principal = $2 AND operation = $3 AND idempotency_key = $4`,
      [...keyParameters, response.status, response.body],
    );

    return { ...response, replayed: false };
  });
