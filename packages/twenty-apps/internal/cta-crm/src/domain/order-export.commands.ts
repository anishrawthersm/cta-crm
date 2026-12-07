import { fail, type CommandResult } from './command-result';
import { DuplicateRecordError, type CrmGateway } from './crm-gateway.type';
import type { ErpAdapter, ErpExport } from './erp-adapter';

const ERP_PREFIX = 'export:';

// Exports pending order requests not yet in a batch and stamps them with the batch, so a repeated
// call never puts an order in two batches. Passing batchId re-downloads that batch unchanged.
export const exportOrderRequests = async (
  gateway: CrmGateway,
  adapter: ErpAdapter,
  input: { batchId?: string },
  now = new Date(),
): Promise<CommandResult<ErpExport & { count: number }>> => {
  const pending = await gateway.listRecordsWhere('orderRequest', { status: { eq: 'PENDING' } }, 1000);

  if (input.batchId !== undefined) {
    const reference = `${ERP_PREFIX}${adapter.key}:${input.batchId}`;
    const batch = pending.filter((request) => request.erpReference === reference);
    if (batch.length === 0) return fail('NOT_FOUND', `No pending order requests in batch ${input.batchId}`);
    return { ok: true, count: batch.length, ...adapter.exportOrders(batch, input.batchId) };
  }

  const fresh = pending.filter((request) => request.erpReference === null || request.erpReference === undefined || request.erpReference === '');
  const batchId = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  for (const request of fresh) {
    await gateway.updateRecord('orderRequest', request.id, { erpReference: `${ERP_PREFIX}${adapter.key}:${batchId}` });
  }

  return { ok: true, count: fresh.length, ...adapter.exportOrders(fresh, batchId) };
};

// Records the ERP's answer once; a different answer later needs NEEDS_RECONCILIATION handling by a person.
export const recordErpDecision = async (
  gateway: CrmGateway,
  input: { requestKey: string; decision: 'ACCEPTED' | 'REJECTED'; erpReference?: string; note?: string },
  now = new Date(),
): Promise<CommandResult<{ orderRequestId: string; status: string; outcome: 'recorded' | 'already_recorded' }>> => {
  if (input.decision !== 'ACCEPTED' && input.decision !== 'REJECTED') return fail('VALIDATION_FAILED', 'decision must be ACCEPTED or REJECTED');

  const request = await gateway.findOneBy('orderRequest', 'requestKey', input.requestKey);
  if (request === undefined) return fail('NOT_FOUND', `Order request ${input.requestKey} not found`);
  if (request.status === input.decision) return { ok: true, orderRequestId: request.id, status: input.decision, outcome: 'already_recorded' };
  if (request.status !== 'PENDING') {
    await gateway.updateRecord('orderRequest', request.id, { status: 'NEEDS_RECONCILIATION', decisionNote: `ERP said ${input.decision} after ${String(request.status)}` });
    return fail('TRANSITION_NOT_ALLOWED', 'Conflicting ERP answer; marked NEEDS_RECONCILIATION');
  }

  await gateway.updateRecord('orderRequest', request.id, {
    status: input.decision,
    ...(input.erpReference === undefined ? {} : { erpReference: input.erpReference }),
    decisionNote: input.note ?? null,
    decidedAt: now.toISOString(),
  });
  return { ok: true, orderRequestId: request.id, status: input.decision, outcome: 'recorded' };
};

export const DEFAULT_REORDER_CYCLE_DAYS = 90;
export const RENEWAL_LEAD_DAYS = 14;

// Repeat business for botanicals: an accepted order becomes a renewal opportunity two weeks
// before the reorder cycle ends. The unique sourceEnquiryKey makes it once per order.
export const createRenewalOpportunities = async (gateway: CrmGateway, { cycleDays = DEFAULT_REORDER_CYCLE_DAYS, now = new Date() }: { cycleDays?: number; now?: Date } = {}) => {
  const result = { checked: 0, created: 0 };

  for (const request of await gateway.listRecordsWhere('orderRequest', { status: { eq: 'ACCEPTED' } }, 1000)) {
    result.checked += 1;
    const decidedAt = new Date(String(request.decidedAt ?? request.requestedAt ?? ''));
    if (Number.isNaN(decidedAt.getTime())) continue;

    const dueAt = new Date(decidedAt.getTime() + cycleDays * 86_400_000);
    if (now.getTime() < dueAt.getTime() - RENEWAL_LEAD_DAYS * 86_400_000) continue;

    const key = `renewal:${request.id}`;
    if ((await gateway.findOneBy('opportunity', 'sourceEnquiryKey', key)) !== undefined) continue;

    const payload = (request.payload ?? {}) as { buyer?: { id?: string; name?: string } | null; quotation?: { name?: string } };
    try {
      await gateway.createRecord('opportunity', {
      name: `Renewal: ${payload.quotation?.name ?? request.requestKey} (${payload.buyer?.name ?? 'buyer'})`,
      stage: 'NEW',
      stageVersion: 1,
      sourceEnquiryKey: key,
      closeDate: dueAt.toISOString(),
      companyId: payload.buyer?.id ?? null,
      });
      result.created += 1;
    } catch (error) {
      // Another run created it first; the unique key kept it to one.
      if (!(error instanceof DuplicateRecordError)) throw error;
    }
  }

  return result;
};
