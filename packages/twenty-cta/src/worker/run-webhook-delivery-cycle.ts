import type { Pool } from 'pg';

import type { Logger } from '../platform/logging/logger.js';
import { deliverDueWebhooks, listWorkspacesWithDueWebhooks, requeueStaleWebhookDeliveries, type WebhookDeliveryResult } from '../outbound/webhooks/webhook.service.js';

export const runWebhookDeliveryCycle = async (options: { pool: Pool; logger: Logger }): Promise<WebhookDeliveryResult> => {
  const total: WebhookDeliveryResult = { delivered: 0, retried: 0, failed: 0 };

  for (const workspaceId of await listWorkspacesWithDueWebhooks(options.pool)) {
    await requeueStaleWebhookDeliveries(options.pool, workspaceId);
    const result = await deliverDueWebhooks({ ...options, workspaceId });
    for (const key of Object.keys(total) as (keyof WebhookDeliveryResult)[]) total[key] += result[key];
  }

  return total;
};
