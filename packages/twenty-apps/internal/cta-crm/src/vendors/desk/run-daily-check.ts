import type { CrmGateway, CrmRecord } from 'src/domain/crm-gateway.type';
import { indiaDate } from 'src/domain/product-documents';
import { settleBill } from 'src/vendors/actions/bill.actions';
import { syncOrderReceipts } from 'src/vendors/actions/purchasing.actions';
import { updateSharedRecord, writeDecision } from 'src/vendors/actions/run-vendor-action';
import { OPEN_PAYEE_STATUSES } from 'src/vendors/domain/payee';
import { currentPolicy } from 'src/vendors/domain/vendor-policy';
import { textOf } from 'src/vendors/domain/record-values';
import type { VendorObjectName } from 'src/vendors/schema/vendor-schema';

import { loadDeskData, type DeskData } from './desk-data';
import { findHistoryProblems } from './vendor-report';
import { buildWorkList, summariseWork, type VendorAlerts } from './work-list';

const MOST_DECISIONS = 20_000;
const REPAIRS_PER_RUN = 300;
const SETTLED_ORDER_STATUSES = ['DRAFT', 'CANCELLED', 'CLOSED'];

export type DailyCheckResult = { historyRepaired: number; payeesRepaired: number; billsMatched: number; changedHistory: string[]; alerts: VendorAlerts };
export type VendorDigest = VendorAlerts & { changedHistory: string[] };

const expectedPayee = (vendor: CrmRecord, changes: readonly CrmRecord[]): Record<string, unknown> | undefined => {
  const own = changes.filter((change) => change.vendorId === vendor.id);
  if (own.some((change) => OPEN_PAYEE_STATUSES.includes(String(change.status)))) return vendor.payeeStatus === 'ON_HOLD' ? undefined : { payeeStatus: 'ON_HOLD' };
  if (vendor.payeeStatus !== 'ON_HOLD') return undefined;
  const applied = own.filter((change) => change.status === 'APPLIED').sort((left, right) => String(right.number).localeCompare(String(left.number)))[0];
  if (applied !== undefined) return { payeeStatus: 'VERIFIED', payeeReference: applied.newReference };
  return { payeeStatus: textOf(vendor.payeeReference) === undefined ? 'NOT_SET' : 'VERIFIED' };
};

const readDecisions = (gateway: CrmGateway) => gateway.listRecords('vendorDecision', MOST_DECISIONS);

// A step writes its record first and the follow-on records after it. If the server stopped in
// between, this finishes the job; it never takes a decision of its own.
export const runDailyCheck = async (gateway: CrmGateway, now: Date): Promise<DailyCheckResult> => {
  const data = await loadDeskData(gateway);
  const { missing, changed } = findHistoryProblems(data, await readDecisions(gateway));
  let historyRepaired = 0;
  for (const gap of missing.slice(0, REPAIRS_PER_RUN)) {
    const entry = { ...gap.entry, vendorId: gap.entry.vendorId ?? (gap.objectName === 'vendor' ? gap.recordId : null) };
    if (await writeDecision(gateway, gap.objectName as VendorObjectName, gap.recordId, entry)) historyRepaired += 1;
  }

  let payeesRepaired = 0;
  for (const vendor of data.vendor) {
    if (expectedPayee(vendor, data.payeeChange) === undefined) continue;
    const failure = await updateSharedRecord(gateway, 'vendor', vendor.id, (current) => expectedPayee(current, data.payeeChange));
    if (failure === undefined) payeesRepaired += 1;
  }

  for (const order of data.purchaseOrder) {
    if (!SETTLED_ORDER_STATUSES.includes(String(order.status)) && data.materialLot.some((lot) => lot.purchaseOrderId === order.id)) await syncOrderReceipts(gateway, order.id);
  }

  const { rules } = currentPolicy(data.vendorPolicy, indiaDate(now));
  const unmatched = data.vendorBill.filter((bill) => bill.holdReasons === 'Not matched yet' && bill.status !== 'CANCELLED');
  for (const bill of unmatched) await settleBill(gateway, bill.id, rules.billPriceTolerancePercent);

  const today = indiaDate(now);
  return { historyRepaired, payeesRepaired, billsMatched: unmatched.length, changedHistory: changed, alerts: summariseWork(buildWorkList(await loadDeskData(gateway), today), today) };
};

export const buildVendorDigest = async (gateway: CrmGateway, now: Date): Promise<VendorDigest | undefined> => {
  const data: DeskData = await loadDeskData(gateway);
  if (data.vendor.length === 0) return undefined;
  const today = indiaDate(now);
  return { ...summariseWork(buildWorkList(data, today), today), changedHistory: findHistoryProblems(data, await readDecisions(gateway)).changed };
};
