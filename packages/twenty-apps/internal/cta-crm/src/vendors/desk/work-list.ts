import type { CrmRecord } from 'src/domain/crm-gateway.type';
import { agreementAlert } from 'src/vendors/domain/agreement';
import { addDays, dateOf, mapOf, nameOf, listOf, numberOf, textOf } from 'src/vendors/domain/record-values';
import { openDisputes, type ImprovementPlan } from 'src/vendors/domain/scorecard';
import type { TeamRole } from 'src/vendors/domain/vendor-team';
import type { VendorObjectName } from 'src/vendors/schema/vendor-schema';

import type { DeskData } from './desk-data';

export const WORK_AREAS = ['Approvals', 'Documents', 'Buying', 'Goods and quality', 'Bills and payees', 'Agreements', 'Performance'] as const;
export type WorkArea = (typeof WORK_AREAS)[number];

export type WorkItem = { key: string; area: WorkArea; title: string; detail: string; dueOn: string | null; isLate: boolean; role: TeamRole | null; objectName: VendorObjectName; recordId: string };

export const EXPIRY_WARNING_DAYS = 30;
const PAYMENT_WARNING_DAYS = 7;
const QUARANTINE_DAYS = 7;

// Everything that waits for a person, from the records as they are now. Nothing here is stored,
// so a step that is done disappears by itself.
export const buildWorkList = (data: DeskData, today: string): WorkItem[] => {
  const items: WorkItem[] = [];
  const soon = addDays(today, EXPIRY_WARNING_DAYS);
  const add = (objectName: VendorObjectName, record: CrmRecord, area: WorkArea, detail: string, options: { dueOn?: string | undefined; role?: TeamRole; suffix?: string } = {}) =>
    items.push({ key: `${objectName}:${record.id}${options.suffix ?? ''}`, area, title: nameOf(record), detail, dueOn: options.dueOn ?? null, isLate: options.dueOn !== undefined && options.dueOn < today, role: options.role ?? null, objectName, recordId: record.id });

  const activeApprovals = data.vendorApproval.filter((approval) => approval.status === 'ACTIVE');
  const usedVendorIds = new Set(activeApprovals.map((approval) => String(approval.vendorId)));
  const renewedNumbers = new Set(data.vendorApproval.filter((approval) => approval.status !== 'CLOSED').map((approval) => textOf(approval.previousApproval)));

  for (const approval of data.vendorApproval) {
    const validUntil = dateOf(approval.validUntil);
    if (approval.status === 'IN_REVIEW') add('vendorApproval', approval, 'Approvals', 'Waiting for a decision', { dueOn: dateOf(approval.decideBy), role: 'approver' });
    else if (approval.status === 'DRAFT') add('vendorApproval', approval, 'Approvals', 'Not sent for approval yet');
    else if (approval.status === 'SUSPENDED') {
      const exit = mapOf<unknown>(approval.exitPlan);
      const open = listOf<{ status: string }>(exit.steps).filter((step) => step.status === 'OPEN').length;
      add('vendorApproval', approval, 'Approvals', exit.steps === undefined ? 'Suspended. Review it again or start the exit' : open > 0 ? `Leaving: ${open} steps still open` : 'Leaving: every step is settled. Close it', { dueOn: dateOf(exit.lastDay), role: 'approver' });
    }
    else if (approval.status === 'ACTIVE' && validUntil !== undefined && validUntil <= soon && !renewedNumbers.has(textOf(approval.number))) add('vendorApproval', approval, 'Approvals', validUntil < today ? 'Expired. Orders are refused until it is renewed' : 'Expires soon', { dueOn: validUntil });
  }
  for (const vendor of data.vendor) {
    if (vendor.identityStatus !== 'VERIFIED') add('vendor', vendor, 'Approvals', vendor.identityStatus === 'MISMATCH' ? 'Legal details do not match the register' : 'Legal details not checked yet');
    const reviewOn = dateOf(vendor.nextReviewOn);
    if (reviewOn !== undefined && reviewOn <= today) add('vendor', vendor, 'Performance', 'Vendor review is due', { dueOn: reviewOn, suffix: ':review' });
  }

  const newerEvidence = (record: CrmRecord) => data.vendorEvidence.some((other) => other.id !== record.id && other.vendorId === record.vendorId && other.evidenceType === record.evidenceType && textOf(other.coversSite) === textOf(record.coversSite) && other.status !== 'REJECTED' && other.status !== 'REVOKED' && (dateOf(other.validUntil) ?? '9999-12-31') > String(dateOf(record.validUntil)));
  for (const evidence of data.vendorEvidence) {
    const validUntil = dateOf(evidence.validUntil);
    if (evidence.status === 'SUBMITTED') add('vendorEvidence', evidence, 'Documents', 'Waiting for a check with the issuer', { role: 'quality' });
    else if (evidence.status === 'VERIFIED' && validUntil !== undefined && validUntil <= soon && usedVendorIds.has(String(evidence.vendorId)) && !newerEvidence(evidence)) add('vendorEvidence', evidence, 'Documents', validUntil < today ? 'Expired' : 'Expires soon. Ask for the new one', { dueOn: validUntil });
  }

  for (const request of data.priceRequest) {
    const closesOn = dateOf(request.closesAt);
    if (request.status === 'OPEN') add('priceRequest', request, 'Buying', closesOn !== undefined && closesOn < today ? 'Time is up. Close it and compare' : 'Open for quotes', { dueOn: closesOn });
    else if (request.status === 'CLOSED') add('priceRequest', request, 'Buying', 'Compared. Propose an award or open another round', { dueOn: dateOf(request.neededBy) });
  }
  for (const award of data.vendorAward) {
    if (award.status === 'PROPOSED') add('vendorAward', award, 'Buying', 'Award waiting for approval', { role: 'approver' });
    else if (award.status === 'APPROVED') add('vendorAward', award, 'Buying', 'Approved. Raise the order');
  }
  for (const order of data.purchaseOrder) {
    const deliverBy = dateOf(order.deliverBy);
    if (order.status === 'DRAFT') add('purchaseOrder', order, 'Buying', 'Order waiting for approval', { role: 'approver' });
    else if (order.status === 'APPROVED') add('purchaseOrder', order, 'Buying', 'Approved. Send it to the vendor and note it');
    else if (order.status === 'ISSUED' || order.status === 'ACKNOWLEDGED' || order.status === 'PART_RECEIVED') add('purchaseOrder', order, 'Goods and quality', deliverBy !== undefined && deliverBy < today ? 'Goods are late' : order.status === 'ISSUED' ? 'Vendor has not confirmed yet' : 'Goods expected', { dueOn: deliverBy });
  }

  for (const lot of data.materialLot) {
    if (lot.status === 'QUARANTINE') add('materialLot', lot, 'Goods and quality', lot.testVerdict === 'FAIL' ? 'Failed a test. Decide on it' : lot.testVerdict === 'PASS' ? 'All tests passed. Release it' : 'In quarantine, tests needed', { role: 'quality', dueOn: dateOf(lot.receivedOn) === undefined ? undefined : addDays(String(dateOf(lot.receivedOn)), QUARANTINE_DAYS) });
    else if ((numberOf(lot.rejectedKg) ?? 0) > (numberOf(lot.returnedKg) ?? 0) && lot.kind === 'SUPPLY') add('materialLot', lot, 'Goods and quality', 'Rejected goods not returned yet');
  }
  for (const spec of data.qualitySpec) if (spec.status === 'DRAFT') add('qualitySpec', spec, 'Goods and quality', 'Specification waiting for approval', { role: 'quality' });
  for (const issue of data.vendorIssue) {
    if (issue.status !== 'CLOSED') add('vendorIssue', issue, 'Goods and quality', issue.status === 'ACTION_DONE' ? 'Check that the fix worked' : issue.status === 'OPEN' ? 'Record what was done at once' : 'Fix not finished', { dueOn: dateOf(issue.dueOn), ...(issue.status === 'ACTION_DONE' ? { role: 'quality' as const } : {}) });
  }

  for (const bill of data.vendorBill) {
    const payBy = dateOf(bill.payBy);
    if (bill.status === 'MATCHED' || (bill.status === 'HELD' && bill.kind === 'INVOICE' && (numberOf(bill.payableAmount) ?? 0) > 0)) add('vendorBill', bill, 'Bills and payees', 'Waiting for payment approval', { dueOn: payBy, role: 'finance' });
    else if (bill.status === 'HELD') add('vendorBill', bill, 'Bills and payees', textOf(bill.holdReasons) ?? 'Held', { dueOn: payBy });
    else if (bill.status === 'DISPUTED') add('vendorBill', bill, 'Bills and payees', 'Disputed', { dueOn: payBy });
    else if (bill.status === 'APPROVED' && bill.kind === 'INVOICE') add('vendorBill', bill, 'Bills and payees', payBy !== undefined && payBy <= addDays(today, PAYMENT_WARNING_DAYS) ? 'Pay now and record it' : 'Approved to pay', { dueOn: payBy, role: 'finance' });
  }
  const payeeSteps: Record<string, string> = { REQUESTED: 'New bank details. Call a contact you already know', VERIFIED: 'New bank details. First finance approval', FIRST_APPROVED: 'New bank details. Second finance approval' };
  for (const change of data.payeeChange) if (payeeSteps[String(change.status)] !== undefined) add('payeeChange', change, 'Bills and payees', String(payeeSteps[String(change.status)]), { role: 'finance' });

  for (const agreement of data.vendorAgreement) {
    const alert = agreementAlert(agreement, today);
    if (alert !== undefined) add('vendorAgreement', agreement, 'Agreements', alert.message, { dueOn: alert.deadline, ...(alert.kind === 'NOTICE_DUE' || alert.kind === 'NOTICE_LATE' ? {} : { role: 'approver' as const }) });
    else if (agreement.status === 'DRAFT') add('vendorAgreement', agreement, 'Agreements', 'Not signed yet');
  }
  for (const card of data.vendorScorecard) {
    const plan = card.improvementPlan as ImprovementPlan | null;
    if (card.status === 'DRAFT') add('vendorScorecard', card, 'Performance', 'Scorecard waiting to be published', { role: 'approver' });
    if (openDisputes(card).length > 0) add('vendorScorecard', card, 'Performance', 'A measure is disputed', { role: 'approver', suffix: ':dispute' });
    if (plan?.status === 'OPEN') add('vendorScorecard', card, 'Performance', plan.misses > 1 ? `Improvement target missed ${plan.misses} times` : 'Check the improvement', { dueOn: plan.checkOn, suffix: ':plan' });
  }
  for (const policy of data.vendorPolicy) if (policy.status === 'DRAFT') add('vendorPolicy', policy, 'Approvals', 'Policy draft not published', { role: 'approver' });

  return items.sort((left, right) => Number(right.isLate) - Number(left.isLate) || (left.dueOn ?? '9999').localeCompare(right.dueOn ?? '9999') || left.title.localeCompare(right.title));
};

export type VendorAlerts = { late: WorkItem[]; soon: WorkItem[]; waiting: number };

export const summariseWork = (items: readonly WorkItem[], today: string): VendorAlerts => ({
  late: items.filter((item) => item.isLate),
  soon: items.filter((item) => !item.isLate && item.dueOn !== null && item.dueOn <= addDays(today, 7)),
  waiting: items.length,
});
