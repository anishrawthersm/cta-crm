import { dispatchDueMessages, flagStaleMessageDispatches, listWorkspacesWithDueMessages, type MessageDispatchOptions, type MessageDispatchResult } from '../outbound/messaging/message-dispatch.service.js';

export const runMessageDispatchCycle = async (options: Omit<MessageDispatchOptions, 'workspaceId'>): Promise<MessageDispatchResult> => {
  const total: MessageDispatchResult = { sent: 0, blocked: 0, deferred: 0, failed: 0, unknown: 0 };

  for (const workspaceId of await listWorkspacesWithDueMessages(options.pool)) {
    await flagStaleMessageDispatches(options.pool, workspaceId);
    const result = await dispatchDueMessages({ ...options, workspaceId });
    for (const key of Object.keys(total) as (keyof MessageDispatchResult)[]) total[key] += result[key];
  }

  return total;
};
