import type { CrmRecord } from 'src/domain/crm-gateway.type';

import { fingerprint } from './fingerprint';
import { listOf, mapOf, numberOf, sameText, textOf } from './record-values';

export type SpecLimit = { code: string; label: string; unit: string | null; minimum: number | null; maximum: number | null; expected: string | null; method: string | null; isRequired: boolean };
export type TestResult = { code: string; value: string; lab: string; method: string | null; reference: string | null; replacesReason: string | null; by: string; at: string };
export type LotUsage = { batch: string; quantityKg: number; customer: string | null; dispatch: string | null; by: string; at: string };
export type TestLine = { code: string; label: string; limit: string; value: string | null; outcome: 'PASS' | 'FAIL' | 'MISSING' };

export const specHash = (spec: CrmRecord) => fingerprint({ productId: spec.productId ?? null, market: textOf(spec.market) ?? null, limits: spec.limits ?? [] });
export const isSpecUsable = (spec: CrmRecord) => spec.status === 'APPROVED' && spec.approvedHash === specHash(spec);

export const describeLimit = ({ minimum, maximum, expected, unit }: SpecLimit) => {
  const suffix = unit === null ? '' : ` ${unit}`;
  if (expected !== null) return expected;
  if (minimum !== null && maximum !== null) return `${minimum} to ${maximum}${suffix}`;
  return minimum !== null ? `at least ${minimum}${suffix}` : `at most ${maximum}${suffix}`;
};

const isWithin = (limit: SpecLimit, value: string): boolean => {
  if (limit.expected !== null) return sameText(limit.expected, value);
  // "Below 0.01" and "ND" are how laboratories write "not detected"; they pass only a pure maximum.
  if (/^(nd|not detected|blq|bdl)$/i.test(value.trim())) return limit.minimum === null;
  const isBelow = /^<\s*/.test(value.trim());
  const parsed = numberOf(value.replace(/^<\s*/, ''));
  if (parsed === undefined || (isBelow && limit.minimum !== null)) return false;
  return (limit.minimum === null || parsed >= limit.minimum) && (limit.maximum === null || parsed <= limit.maximum);
};

export const judgeTests = (limits: readonly SpecLimit[], results: readonly TestResult[]): { verdict: 'PASS' | 'FAIL' | 'INCOMPLETE' | 'NOT_TESTED'; lines: TestLine[] } => {
  const lines = limits.map((limit): TestLine => {
    const latest = results.filter((result) => result.code === limit.code).at(-1);
    return { code: limit.code, label: limit.label, limit: describeLimit(limit), value: latest?.value ?? null, outcome: latest === undefined ? 'MISSING' : isWithin(limit, latest.value) ? 'PASS' : 'FAIL' };
  });
  if (results.length === 0) return { verdict: 'NOT_TESTED', lines };
  if (lines.some((line) => line.outcome === 'FAIL')) return { verdict: 'FAIL', lines };
  const isIncomplete = lines.length === 0 || lines.some((line, index) => line.outcome === 'MISSING' && limits[index]?.isRequired);
  return { verdict: isIncomplete ? 'INCOMPLETE' : 'PASS', lines };
};

export const usableKg = (lot: CrmRecord) =>
  lot.status === 'RELEASED' ? Math.max(0, (numberOf(lot.acceptedKg) ?? 0) - listOf<LotUsage>(lot.usages).reduce((sum, usage) => sum + usage.quantityKg, 0)) : 0;

export type LotTrace = { lots: { lotId: string; lot: string; vendorId: string; supplierLot: string | null; receivedOn: string | null; quantityKg: number }[]; uses: { lot: string; batch: string; quantityKg: number; customer: string | null; dispatch: string | null }[] };

// Works both ways: from a vendor's lot to batches and customers, or from a batch back to its lots
// and on to everything else those lots went into.
export const traceLots = (lots: readonly CrmRecord[], search: string): LotTrace => {
  const isNamed = (lot: CrmRecord) => lot.id === search || sameText(lot.number, search) || sameText(lot.supplierLot, search);
  const isUsedIn = (lot: CrmRecord) => listOf<LotUsage>(lot.usages).some((usage) => sameText(usage.batch, search) || sameText(usage.dispatch, search));
  const found = lots.filter((lot) => isNamed(lot) || isUsedIn(lot));
  return {
    lots: found.map((lot) => ({ lotId: lot.id, lot: textOf(lot.number) ?? lot.id, vendorId: String(lot.vendorId ?? ''), supplierLot: textOf(lot.supplierLot) ?? null, receivedOn: textOf(lot.receivedOn)?.slice(0, 10) ?? null, quantityKg: numberOf(lot.receivedKg) ?? 0 })),
    uses: found.flatMap((lot) => listOf<LotUsage>(lot.usages).map((usage) => ({ lot: textOf(lot.number) ?? lot.id, batch: usage.batch, quantityKg: usage.quantityKg, customer: usage.customer, dispatch: usage.dispatch }))),
  };
};

export type OrderReceipt = { receivedKg: number; acceptedKg: number; rejectedKg: number; receivedOn: string | null };

// Recomputed from the lots each time, so a missed or repeated update corrects itself.
export const orderReceiptPatch = (order: CrmRecord, lots: readonly CrmRecord[]) => {
  const receipts = Object.fromEntries(
    lots
      .filter((lot) => lot.purchaseOrderId === order.id && lot.kind === 'SUPPLY')
      .map((lot): [string, OrderReceipt] => [lot.id, { receivedKg: numberOf(lot.receivedKg) ?? 0, acceptedKg: numberOf(lot.acceptedKg) ?? 0, rejectedKg: numberOf(lot.rejectedKg) ?? 0, receivedOn: textOf(lot.receivedOn)?.slice(0, 10) ?? null }]),
  );
  const total = (name: 'receivedKg' | 'acceptedKg' | 'rejectedKg') => Object.values(receipts).reduce((sum, receipt) => sum + receipt[name], 0);
  const receivedKg = total('receivedKg');
  // Rejected goods are still owed, so the order stays open for their replacement.
  const isComplete = receivedKg - total('rejectedKg') >= (numberOf(order.quantityKg) ?? Number.POSITIVE_INFINITY);
  const isMoving = ['ISSUED', 'ACKNOWLEDGED', 'PART_RECEIVED', 'RECEIVED'].includes(String(order.status));
  const status = !isMoving || receivedKg === 0 ? order.status : isComplete ? 'RECEIVED' : 'PART_RECEIVED';
  const patch = { receipts, receivedKg, acceptedKg: total('acceptedKg'), status };
  const isSame = fingerprint({ receipts: mapOf(order.receipts), receivedKg: numberOf(order.receivedKg) ?? 0, acceptedKg: numberOf(order.acceptedKg) ?? 0, status: order.status }) === fingerprint(patch);
  return isSame ? undefined : patch;
};
