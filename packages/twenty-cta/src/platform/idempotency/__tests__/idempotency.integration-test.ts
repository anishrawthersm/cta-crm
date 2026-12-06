import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import {
  createTestPool,
  resetTestDatabase,
  WORKSPACE_A,
  WORKSPACE_B,
} from '../../../testing/test-database.js';
import { withTenantTransaction } from '../../database/tenant-transaction.js';
import { executeIdempotent, IdempotencyKeyConflictError } from '../idempotency.service.js';

const pool = createTestPool();

const execute = (overrides: Partial<Parameters<typeof executeIdempotent>[0]> = {}) => {
  let handlerCalls = 0;
  const promise = executeIdempotent({
    pool,
    workspaceId: WORKSPACE_A,
    principal: 'user:anish',
    operation: 'POST /api/v1/leads/{id}/convert',
    idempotencyKey: 'key-1',
    request: { leadId: 'lead-1', createOpportunity: true },
    handler: async () => {
      handlerCalls += 1;
      return { status: 201, body: { conversionId: 'conv-1' } };
    },
    ...overrides,
  });

  return { promise, handlerCalls: () => handlerCalls };
};

describe('idempotency keys', () => {
  beforeEach(() => resetTestDatabase(pool));
  afterAll(() => pool.end());

  it('returns the stored result on exact replay without running the handler again', async () => {
    const first = execute();
    expect(await first.promise).toEqual({
      status: 201,
      body: { conversionId: 'conv-1' },
      replayed: false,
    });

    const replay = execute({ request: { createOpportunity: true, leadId: 'lead-1' } });
    expect(await replay.promise).toEqual({
      status: 201,
      body: { conversionId: 'conv-1' },
      replayed: true,
    });
    expect(replay.handlerCalls()).toBe(0);
  });

  it('rejects the same key with a different payload', async () => {
    await execute().promise;

    await expect(
      execute({ request: { leadId: 'lead-2', createOpportunity: true } }).promise,
    ).rejects.toBeInstanceOf(IdempotencyKeyConflictError);
  });

  it('scopes keys by tenant, principal and operation', async () => {
    await execute().promise;

    for (const overrides of [
      { workspaceId: WORKSPACE_B },
      { principal: 'user:other' },
      { operation: 'POST /api/v1/contacts/merges' },
    ]) {
      expect((await execute(overrides).promise).replayed).toBe(false);
    }
  });

  it('runs the handler once when two identical requests race', async () => {
    let handlerCalls = 0;
    const handler = async () => {
      handlerCalls += 1;
      await new Promise((resolve) => setTimeout(resolve, 100));
      return { status: 201, body: { conversionId: 'conv-1' } };
    };

    const results = await Promise.all([
      execute({ handler }).promise,
      execute({ handler }).promise,
    ]);

    expect(handlerCalls).toBe(1);
    expect(results.map((result) => result.replayed).sort()).toEqual([false, true]);
  });

  it('rolls back the key claim when the handler fails', async () => {
    await expect(
      execute({
        handler: async () => {
          throw new Error('domain validation failed');
        },
      }).promise,
    ).rejects.toThrow('domain validation failed');

    expect((await execute().promise).replayed).toBe(false);
  });

  it('treats an expired key as unused', async () => {
    await execute().promise;
    await withTenantTransaction(pool, WORKSPACE_A, (client) =>
      client.query("UPDATE cta.idempotency_record SET expires_at = now() - interval '1 second'"),
    );

    expect((await execute({ request: { leadId: 'lead-9' } }).promise).replayed).toBe(false);
  });
});
