import type { CrmRecord } from 'src/domain/crm-gateway.type';

import type { OrderReceipt } from './lot-quality';
import { dateOf, listOf, mapOf, numberOf, round, textOf } from './record-values';

export type MetricCode = 'QUALITY' | 'DELIVERY' | 'BILLING' | 'DOCUMENTS' | 'ISSUES';
export type Metric = { code: string; label: string; weight: number; value: number | null; sample: number; detail: string; correctedFrom?: number | null };
export type ScoreResult = { coverage: number; score: number | null; band: 'GOOD' | 'WATCH' | 'STOP' | 'NOT_ENOUGH_DATA' };
export type Dispute = { id: string; metric: string; claim: string; status: 'OPEN' | 'CORRECTED' | 'UPHELD'; raisedAt: string; original?: number | null; corrected?: number | null; grounds?: string; decidedBy?: string };
export type ImprovementPlan = { metric: string; baseline: number | null; target: number; actions: string; ownerName: string; checkOn: string; misses: number; status: 'OPEN' | 'MET'; checks: { on: string; value: number; outcome: 'MET' | 'MISSED' }[] };

// A total over part of the weight would flatter or punish a vendor for data nobody has.
export const scoreMetrics = (metrics: readonly Metric[], bands: { good: number; watch: number }): ScoreResult => {
  const known = metrics.filter((metric) => metric.value !== null);
  const coverage = round(known.reduce((sum, metric) => sum + metric.weight, 0));
  if (coverage < 100) return { coverage, score: null, band: 'NOT_ENOUGH_DATA' };
  const score = round(known.reduce((sum, metric) => sum + (metric.weight * (metric.value as number)) / 100, 0), 1);
  return { coverage, score, band: score >= bands.good ? 'GOOD' : score >= bands.watch ? 'WATCH' : 'STOP' };
};

const ISSUE_POINTS: Record<string, number> = { CRITICAL: 50, MAJOR: 25, MINOR: 5 };

export type ScorecardData = { lots: readonly CrmRecord[]; orders: readonly CrmRecord[]; bills: readonly CrmRecord[]; issues: readonly CrmRecord[]; approvalsChecked: number; approvalsComplete: number };

export const measureVendor = (data: ScorecardData, from: string, to: string): Metric[] => {
  const isInside = (value: unknown) => {
    const date = dateOf(value);
    return date !== undefined && date >= from && date <= to;
  };
  const share = (part: number, whole: number) => (whole === 0 ? null : round((part / whole) * 100, 1));

  const decided = data.lots.filter((lot) => lot.kind === 'SUPPLY' && ['RELEASED', 'REJECTED', 'RECALLED'].includes(String(lot.status)) && isInside(lot.receivedOn));
  const kilos = (name: 'acceptedKg' | 'receivedKg') => decided.reduce((sum, lot) => sum + (lot.status === 'RECALLED' && name === 'acceptedKg' ? 0 : (numberOf(lot[name]) ?? 0)), 0);

  const due = data.orders.filter((order) => isInside(order.deliverBy) && textOf(order.issuedAt) !== undefined && order.status !== 'CANCELLED');
  const onTime = due.filter((order) => {
    const received = Object.values(mapOf<OrderReceipt>(order.receipts)).filter((receipt) => receipt.receivedOn !== null && receipt.receivedOn <= (dateOf(order.deliverBy) as string));
    return received.reduce((sum, receipt) => sum + receipt.receivedKg, 0) >= (numberOf(order.quantityKg) ?? Number.POSITIVE_INFINITY);
  });

  const bills = data.bills.filter((bill) => bill.kind === 'INVOICE' && bill.status !== 'CANCELLED' && isInside(bill.billDate));
  const correct = bills.filter((bill) => textOf(bill.holdReasons) === undefined && bill.status !== 'DISPUTED');
  const issues = data.issues.filter((issue) => isInside(issue.createdAt));
  const points = Math.max(0, 100 - issues.reduce((sum, issue) => sum + (ISSUE_POINTS[String(issue.severity)] ?? 0), 0));

  return [
    { code: 'QUALITY', label: 'Accepted quality', weight: 40, value: share(kilos('acceptedKg'), kilos('receivedKg')), sample: decided.length, detail: `${round(kilos('acceptedKg'))} of ${round(kilos('receivedKg'))} kg accepted` },
    { code: 'DELIVERY', label: 'On time and complete', weight: 30, value: share(onTime.length, due.length), sample: due.length, detail: `${onTime.length} of ${due.length} orders` },
    { code: 'BILLING', label: 'Correct bills', weight: 10, value: share(correct.length, bills.length), sample: bills.length, detail: `${correct.length} of ${bills.length} bills` },
    { code: 'DOCUMENTS', label: 'Documents in order', weight: 10, value: share(data.approvalsComplete, data.approvalsChecked), sample: data.approvalsChecked, detail: `${data.approvalsComplete} of ${data.approvalsChecked} approvals complete today` },
    { code: 'ISSUES', label: 'Few issues', weight: 10, value: decided.length === 0 && issues.length === 0 ? null : points, sample: issues.length, detail: `${issues.length} reported` },
  ];
};

export const openDisputes = (scorecard: CrmRecord) => listOf<Dispute>(scorecard.disputes).filter((dispute) => dispute.status === 'OPEN');
