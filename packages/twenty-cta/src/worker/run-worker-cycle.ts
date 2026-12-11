import type { Pool } from 'pg';

import type { AdapterRegistry } from '../connectors/adapter-registry.js';
import { listWorkspacesWithPendingWork } from '../platform/connections/connection-store.js';
import { processPendingReceipts } from '../platform/inbound/receipt-processor.js';
import type { Logger } from '../platform/logging/logger.js';
import { relayOutbox, type EventPublisher } from '../platform/outbox/outbox-relay.js';

export type WorkerCycleOptions = {
  pool: Pool;
  adapterRegistry: AdapterRegistry;
  publisher: EventPublisher;
  logger: Logger;
};

export type WorkerCycleResult = {
  workspaces: number;
  normalized: number;
  quarantined: number;
  published: number;
};

// One bounded batch per tenant per cycle keeps a busy tenant from starving the others.
export const runWorkerCycle = async ({
  pool,
  adapterRegistry,
  publisher,
  logger,
}: WorkerCycleOptions): Promise<WorkerCycleResult> => {
  const workspaceIds = await listWorkspacesWithPendingWork(pool);
  const result: WorkerCycleResult = {
    workspaces: workspaceIds.length,
    normalized: 0,
    quarantined: 0,
    published: 0,
  };

  for (const workspaceId of workspaceIds) {
    const receipts = await processPendingReceipts({ pool, workspaceId, adapterRegistry, logger });
    const outbox = await relayOutbox({ pool, workspaceId, publisher, logger });

    result.normalized += receipts.normalized;
    result.quarantined += receipts.quarantined;
    result.published += outbox.published;
  }

  return result;
};
