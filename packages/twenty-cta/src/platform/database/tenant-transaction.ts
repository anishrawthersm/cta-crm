import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';

const workspaceIdSchema = z.uuid();

const runInTransaction = async <TResult>(
  pool: Pool,
  workspaceId: string | undefined,
  callback: (client: PoolClient) => Promise<TResult>,
): Promise<TResult> => {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    // Dropping to cta_app keeps RLS in force even when the pool logs in as an owner.
    await client.query('SET LOCAL ROLE cta_app');
    if (workspaceId !== undefined) {
      await client.query("SELECT set_config('cta.workspace_id', $1, true)", [
        workspaceId,
      ]);
    }
    const result = await callback(client);
    await client.query('COMMIT');

    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
};

export const withTenantTransaction = <TResult>(
  pool: Pool,
  workspaceId: string,
  callback: (client: PoolClient) => Promise<TResult>,
): Promise<TResult> =>
  runInTransaction(pool, workspaceIdSchema.parse(workspaceId), callback);

// No tenant context: only the SECURITY DEFINER routing functions return rows.
export const withRoutingTransaction = <TResult>(
  pool: Pool,
  callback: (client: PoolClient) => Promise<TResult>,
): Promise<TResult> => runInTransaction(pool, undefined, callback);
