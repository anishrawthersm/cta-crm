import { dispatchDueEmails, flagStaleDispatches, listWorkspacesWithDueSends, type DispatchOptions, type DispatchResult } from '../outbound/email/email-dispatch.service.js';

export const runEmailDispatchCycle = async (options: Omit<DispatchOptions, 'workspaceId'>): Promise<DispatchResult> => {
  const total: DispatchResult = { sent: 0, blocked: 0, deferred: 0, failed: 0, unknown: 0 };

  for (const workspaceId of await listWorkspacesWithDueSends(options.pool)) {
    await flagStaleDispatches(options.pool, workspaceId);
    const result = await dispatchDueEmails({ ...options, workspaceId });
    for (const key of Object.keys(total) as (keyof DispatchResult)[]) total[key] += result[key];
  }

  return total;
};
