import type { CrmRecord } from 'src/domain/crm-gateway.type';
import type { ActionLogEntry } from 'src/vendors/actions/vendor-action.types';
import { logEntryHash } from 'src/vendors/actions/run-vendor-action';
import { fingerprint } from 'src/vendors/domain/fingerprint';
import { addDays, dateOf, listOf, moneyOf, nameOf, numberOf, round, textOf } from 'src/vendors/domain/record-values';
import { RISK_TIERS } from 'src/vendors/schema/vendor-values';

import type { DeskData } from './desk-data';

export type VendorReport = {
  counts: { label: string; value: number }[];
  spend: { vendor: string; currency: string; billed: number; paid: number; held: number }[];
  singleSource: { product: string; vendor: string }[];
  expiring: { month: string; approvals: number; documents: number; agreements: number }[];
  riskTiers: { label: string; value: number }[];
};

// Money in different currencies is never added together here.
export const buildVendorReport = (data: DeskData, products: readonly CrmRecord[], today: string): VendorReport => {
  const vendorName = (id: unknown) => nameOf(data.vendor.find((vendor) => vendor.id === id), 'Vendor');
  const active = data.vendorApproval.filter((approval) => approval.status === 'ACTIVE' && (dateOf(approval.validUntil) ?? '9999-12-31') >= today);
  const spend = new Map<string, VendorReport['spend'][number]>();
  for (const bill of data.vendorBill) {
    const currency = moneyOf(bill.amount)?.currency ?? 'INR';
    if (bill.kind !== 'INVOICE' || bill.status === 'CANCELLED') continue;
    const key = `${String(bill.vendorId)}:${currency}`;
    const row = spend.get(key) ?? { vendor: vendorName(bill.vendorId), currency, billed: 0, paid: 0, held: 0 };
    row.billed = round(row.billed + (moneyOf(bill.amount)?.amount ?? 0) + (moneyOf(bill.taxAmount)?.amount ?? 0));
    row.paid = round(row.paid + (numberOf(bill.paidAmount) ?? 0));
    row.held = round(row.held + (numberOf(bill.heldAmount) ?? 0));
    spend.set(key, row);
  }

  const byProduct = new Map<string, Set<string>>();
  for (const approval of active) byProduct.set(String(approval.productId), (byProduct.get(String(approval.productId)) ?? new Set()).add(String(approval.vendorId)));
  const horizon = addDays(today, 92);
  const months = [...new Set([0, 31, 62].map((days) => addDays(today, days).slice(0, 7)))];
  const ending = (records: readonly CrmRecord[], field: string, month: string) => records.filter((record) => dateOf(record[field])?.slice(0, 7) === month && String(dateOf(record[field])) >= today && String(dateOf(record[field])) <= horizon).length;

  return {
    counts: [
      { label: 'Vendors', value: data.vendor.length },
      { label: 'Active approvals', value: active.length },
      { label: 'Open orders', value: data.purchaseOrder.filter((order) => ['APPROVED', 'ISSUED', 'ACKNOWLEDGED', 'PART_RECEIVED'].includes(String(order.status))).length },
      { label: 'Lots in quarantine', value: data.materialLot.filter((lot) => lot.status === 'QUARANTINE').length },
      { label: 'Open issues', value: data.vendorIssue.filter((issue) => issue.status !== 'CLOSED').length },
    ],
    spend: [...spend.values()].sort((left, right) => right.billed - left.billed),
    singleSource: [...byProduct.entries()].filter(([, vendors]) => vendors.size === 1).map(([productId, vendors]) => ({ product: nameOf(products.find((product) => product.id === productId), 'Product'), vendor: vendorName([...vendors][0]) })),
    expiring: months.map((month) => ({ month, approvals: ending(active, 'validUntil', month), documents: ending(data.vendorEvidence.filter((evidence) => evidence.status === 'VERIFIED'), 'validUntil', month), agreements: ending(data.vendorAgreement.filter((agreement) => agreement.status === 'EXECUTED'), 'noticeDeadline', month) })),
    riskTiers: RISK_TIERS.map(([tier, label]) => ({ label, value: active.filter((approval) => approval.riskTier === tier).length })).filter((row) => row.value > 0),
  };
};

// A cell that starts like a formula would run when the file is opened in a spreadsheet.
const cell = (value: unknown) => {
  const text = String(value ?? '').replace(/\r?\n/g, ' ');
  const safe = /^\s*[=+\-@\t]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
};
export const toCsv = (columns: readonly string[], rows: readonly (readonly unknown[])[]) => [columns, ...rows].map((row) => row.map(cell).join(',')).join('\r\n');

export type AuditFile = { fileName: string; csv: string; decisions: number; problems: string[]; manifest: string };

// History of one vendor with a fingerprint over every line; an edited line no longer matches its own.
export const buildAuditFile = (vendor: CrmRecord, decisions: readonly CrmRecord[], today: string): AuditFile => {
  const ordered = [...decisions].sort((left, right) => String(left.decidedAt).localeCompare(String(right.decidedAt)));
  const rows = ordered.map((decision) => [decision.decidedAt, decision.actorName, decision.action, decision.subjectObject, decision.subjectId, decision.fromStatus, decision.toStatus, decision.name, decision.reason, decision.policyKey, decision.entryHash]);
  const csv = toCsv(['At', 'By', 'Step', 'Record type', 'Record', 'From', 'To', 'What happened', 'Reason', 'Policy', 'Fingerprint'], rows);
  return { fileName: `vendor-history-${(textOf(vendor.name) ?? 'vendor').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${today}.csv`, csv, decisions: rows.length, problems: ordered.filter((decision) => textOf(decision.entryHash) === undefined).map((decision) => `${nameOf(decision)} has no fingerprint`), manifest: fingerprint(rows) };
};

export type HistoryGap = { objectName: string; recordId: string; entry: ActionLogEntry };

export const findHistoryProblems = (data: DeskData, decisions: readonly CrmRecord[]): { missing: HistoryGap[]; changed: string[] } => {
  const byKey = new Map(decisions.map((decision) => [String(decision.createKey), decision]));
  const missing: HistoryGap[] = [];
  const changed: string[] = [];
  for (const [objectName, records] of Object.entries(data)) {
    for (const record of records) {
      for (const entry of listOf<ActionLogEntry>(record.actionLog)) {
        const decision = byKey.get(`${objectName}:${record.id}@${entry.versionAfter}`);
        if (decision === undefined) missing.push({ objectName, recordId: record.id, entry });
        else if (decision.entryHash !== logEntryHash(entry)) changed.push(`${nameOf(record)}: ${entry.message}`);
      }
    }
  }
  return { missing, changed };
};

