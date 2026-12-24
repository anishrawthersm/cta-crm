import type { CrmRecord } from 'src/domain/crm-gateway.type';
import { formatInr } from 'src/command/registry/helpers';
import type { ActionContext, ActionLogEntry } from 'src/vendors/actions/vendor-action.types';
import { agreementAlert, noticeDeadline } from 'src/vendors/domain/agreement';
import { billedByOthers } from 'src/vendors/domain/bill-match';
import { priceRequestText, type Comparison, type Invitation } from 'src/vendors/domain/compare-bids';
import { evaluateRequirements, loadApprovalFacts, purchaseRefusals } from 'src/vendors/domain/evaluate-approval';
import { isSpecUsable, judgeTests, traceLots, usableKg, type SpecLimit, type TestResult } from 'src/vendors/domain/lot-quality';
import { dateOf, labelOf, listOf, mapOf, moneyOf, nameOf, numberOf, round, textOf } from 'src/vendors/domain/record-values';
import type { ImprovementPlan, Metric } from 'src/vendors/domain/scorecard';
import { indiaDate } from 'src/domain/product-documents';
import { VENDOR_SCHEMA, vendorObjectFields, type VendorObjectName } from 'src/vendors/schema/vendor-schema';

import { changeForms, followUpForms, mainStep, type ActionForm } from './action-forms';

export type PanelCheck = { label: string; state: 'ok' | 'problem' | 'note'; detail: string };
export type PanelTable = { title: string; columns: string[]; rows: string[][] };
export type PanelHistory = { at: string; who: string; what: string; reason: string | null };
export type RecordPanel = {
  objectName: VendorObjectName;
  recordId: string;
  version: number;
  kindLabel: string;
  title: string;
  status: { label: string; color: string } | null;
  headline: string;
  facts: { label: string; value: string }[];
  checks: PanelCheck[];
  tables: PanelTable[];
  text: { title: string; body: string } | null;
  actions: ActionForm[];
  followUps: ActionForm[];
  mainStep: string | null;
  history: PanelHistory[];
};

const kilos = (value: unknown) => `${round(numberOf(value) ?? 0, 3)} kg`;
const priceOf = (value: unknown) => {
  const money = moneyOf(value);
  return money === undefined ? '–' : money.currency === 'INR' ? `${formatInr(money.amount)}${money.amount % 1 === 0 ? '' : ` (${round(money.amount)})`}` : `${money.currency} ${round(money.amount)}`;
};
const selectLabel = (objectName: VendorObjectName, field: string, value: unknown) => {
  const options = vendorObjectFields(objectName).find((spec) => spec.name === field)?.options ?? [];
  return { label: labelOf(options, value), color: options.find(([option]) => option === value)?.[2] ?? 'gray' };
};
const facts = (entries: [string, string | number | null | undefined][]) => entries.flatMap(([label, value]) => (value === undefined || value === null || value === '' ? [] : [{ label, value: String(value) }]));

type Body = Pick<RecordPanel, 'headline'> & Partial<Pick<RecordPanel, 'facts' | 'checks' | 'tables' | 'text'>>;
type Builder = (record: CrmRecord, context: ActionContext, today: string, vendor: CrmRecord | undefined, product: CrmRecord | undefined) => Promise<Body> | Body;

const BUILDERS: Partial<Record<VendorObjectName, Builder>> = {
  vendor: async (vendor, { gateway }) => {
    const approvals = await gateway.listRecordsWhere('vendorApproval', { vendorId: { eq: vendor.id } }, 200);
    const active = approvals.filter((approval) => approval.status === 'ACTIVE');
    const evidence = await gateway.listRecordsWhere('vendorEvidence', { vendorId: { eq: vendor.id } }, 200);
    return {
      headline: vendor.onHold === true ? `On hold: ${textOf(vendor.holdReason) ?? 'no reason given'}` : active.length === 0 ? 'Nothing is approved with this vendor yet. Being listed approves nothing.' : `${active.length} ${active.length === 1 ? 'approval is' : 'approvals are'} active.`,
      facts: facts([['Type', selectLabel('vendor', 'vendorType', vendor.vendorType).label], ['Identity', selectLabel('vendor', 'identityStatus', vendor.identityStatus).label], ['Bank details', selectLabel('vendor', 'payeeStatus', vendor.payeeStatus).label], ['Score', numberOf(vendor.score) === undefined ? undefined : `${String(vendor.score)}, ${selectLabel('vendor', 'scoreBand', vendor.scoreBand).label}`], ['GSTIN', textOf(vendor.gstin)], ['Size', textOf(vendor.enterpriseClass) === undefined ? 'Not known' : selectLabel('vendor', 'enterpriseClass', vendor.enterpriseClass).label]]),
      tables: [
        { title: 'Approvals', columns: ['Approval', 'Status', 'Until', 'Largest order'], rows: approvals.map((approval) => [nameOf(approval), selectLabel('vendorApproval', 'status', approval.status).label, dateOf(approval.validUntil) ?? '–', numberOf(approval.maxOrderInr) === undefined ? '–' : formatInr(numberOf(approval.maxOrderInr) as number)]) },
        { title: 'Documents', columns: ['Document', 'Status', 'Valid until'], rows: evidence.map((record) => [selectLabel('vendorEvidence', 'evidenceType', record.evidenceType).label, selectLabel('vendorEvidence', 'status', record.status).label, dateOf(record.validUntil) ?? '–']) },
      ].filter((table) => table.rows.length > 0),
    };
  },
  vendorApproval: async (approval, context, today) => {
    const loaded = await loadApprovalFacts(context.gateway, approval, context.now, { useApprovedPolicy: approval.status === 'ACTIVE' });
    if (loaded === undefined) return { headline: 'The vendor of this approval was not found.' };
    const requirements = evaluateRequirements(loaded, today);
    const missing = requirements.filter((requirement) => requirement.status === 'MISSING');
    const refusals = approval.status !== 'ACTIVE' ? [] : purchaseRefusals(loaded, { vendorId: String(approval.vendorId), productId: String(approval.productId), deliverySite: String(approval.deliverySite), supplierSite: textOf(approval.supplierSite), valueInr: 0 }, today);
    const steps = listOf<{ label: string; status: string; note: string | null }>(mapOf(approval.exitPlan).steps);
    return {
      headline: approval.status === 'ACTIVE' ? (refusals.length === 0 ? 'Orders can be placed inside this scope.' : `Orders are refused now. ${refusals.join('. ')}.`) : steps.length > 0 ? `${steps.filter((step) => step.status === 'OPEN').length} exit steps are still open.` : missing.length === 0 ? 'Everything the policy asks for is there.' : `${missing.length} ${missing.length === 1 ? 'thing is' : 'things are'} missing before this can be approved.`,
      facts: facts([['Vendor', nameOf(loaded.vendor)], ['Product', nameOf(loaded.product, '–')], ['Delivery site', textOf(approval.deliverySite)], ['Vendor site', textOf(approval.supplierSite) ?? 'Any'], ['Largest order', numberOf(approval.maxOrderInr) === undefined ? 'No limit set' : formatInr(numberOf(approval.maxOrderInr) as number)], ['Risk', selectLabel('vendorApproval', 'riskTier', approval.riskTier).label], ['Valid', dateOf(approval.validFrom) === undefined ? undefined : `${dateOf(approval.validFrom)} to ${dateOf(approval.validUntil) ?? '–'}`], ['Policy', loaded.policy.key]]),
      checks: [
        ...requirements.map((requirement): PanelCheck => ({ label: requirement.label, state: requirement.status === 'MET' ? 'ok' : requirement.status === 'WAIVED' ? 'note' : 'problem', detail: requirement.detail })),
        ...steps.map((step): PanelCheck => ({ label: `Exit: ${step.label}`, state: step.status === 'OPEN' ? 'problem' : 'ok', detail: step.note ?? 'Open' })),
      ],
    };
  },
  priceRequest: (request, context, _today, _vendor, product) => {
    const invitations = listOf<Invitation>(request.invitations);
    const comparison = request.comparison as Comparison | null;
    return {
      headline: request.status === 'CLOSED' || request.status === 'AWARDED' ? (comparison?.recommendation ?? 'Compared.') : request.status === 'OPEN' ? `Quotes are accepted until ${dateOf(request.closesAt) ?? '–'}. Prices are compared after that.` : 'Add the vendors to ask, then open it.',
      facts: facts([['Product', nameOf(product, '–')], ['Quantity', kilos(request.quantityKg)], ['Deliver to', textOf(request.deliverySite)], ['Needed by', dateOf(request.neededBy)], ['Round', numberOf(request.round)], ['Weights', Object.entries(mapOf<number>(request.weights)).map(([name, weight]) => `${name} ${weight}%`).join(', ')], ['Awarded', kilos(Object.values(mapOf<number>(request.allocations)).reduce((sum, value) => sum + value, 0))]]),
      tables: [
        ...(comparison === null || comparison === undefined || request.status === 'OPEN' ? [] : [{ title: `Comparison${comparison.ratesAsOf === null ? '' : `, rates of ${comparison.ratesAsOf}`}`, columns: ['Rank', 'Vendor', 'Quote', 'Landed ₹ per kg', 'Total', 'Gaps'], rows: comparison.bids.map((bid) => [String(bid.rank ?? '–'), bid.vendorName, bid.price, bid.cost === null ? '–' : String(round(bid.cost.perKgInr)), bid.total === null ? '–' : String(bid.total), bid.problems.join('. ')]) }]),
        { title: 'Vendors asked', columns: ['Vendor', 'State', 'Sent'], rows: invitations.map((invitation) => [invitation.vendorName, invitation.status === 'QUOTED' ? `Quoted ${invitation.revision}` : invitation.status === 'DECLINED' ? 'Will not quote' : 'Waiting', invitation.sentOn === null ? 'Not noted' : `${invitation.sentVia}, ${invitation.sentOn}`]) },
        { title: 'Questions and answers', columns: ['Question', 'Answer'], rows: listOf<{ question: string; answer: string }>(request.clarifications).map((entry) => [entry.question, entry.answer]) },
      ].filter((table) => table.rows.length > 0),
      text: request.status === 'OPEN' ? { title: 'Text to send yourself', body: priceRequestText(request, nameOf(product, 'the product'), context.settings.buyingEntity, dateOf(request.closesAt)) } : null,
    };
  },
  vendorAward: (award, _context, _today, vendor, product) => ({
    headline: textOf(award.justification) ?? 'Award',
    facts: facts([['Vendor', nameOf(vendor)], ['Product', nameOf(product, '–')], ['Quantity', kilos(award.quantityKg)], ['Price per kg', priceOf(award.pricePerKg)], ['Landed per kg', numberOf(award.landedPerKgInr) === undefined ? undefined : `₹${round(numberOf(award.landedPerKgInr) as number)}`], ['Value', numberOf(award.valueInr) === undefined ? undefined : formatInr(numberOf(award.valueInr) as number)], ['Decided by', textOf(award.decidedBy)], ['Note', textOf(award.decisionNote)]]),
  }),
  purchaseOrder: (order, _context, _today, vendor, product) => {
    const accepted = numberOf(order.acceptedKg) ?? 0;
    return {
      headline: textOf(order.statusNote) ?? `${kilos(order.receivedKg)} of ${kilos(order.quantityKg)} received, ${kilos(accepted)} accepted.`,
      facts: facts([['Vendor', nameOf(vendor)], ['Product', nameOf(product, '–')], ['Quantity', kilos(order.quantityKg)], ['Price per kg', priceOf(order.pricePerKg)], ['Value', numberOf(order.valueInr) === undefined ? undefined : formatInr(numberOf(order.valueInr) as number)], ['Deliver by', dateOf(order.deliverBy)], ['Deliver to', textOf(order.deliverySite)], ['Payment days', numberOf(order.paymentDays)], ['Revision', numberOf(order.revision)], ['Accepted, not billed', kilos(accepted - billedByOthers(order, ''))], ['Raised by', textOf(order.raisedByName)], ['Approved by', textOf(order.approvedBy)]]),
      tables: [{ title: 'Earlier terms', columns: ['Revision', 'Quantity', 'Price per kg', 'Deliver by'], rows: listOf<Record<string, unknown>>(order.revisions).map((revision) => [String(revision.revision), kilos(revision.quantityKg), priceOf(revision.pricePerKg), String(revision.deliverBy ?? '–')]) }].filter((table) => table.rows.length > 0),
    };
  },
  materialLot: async (lot, { gateway }, _today, vendor, product) => {
    const spec = (await gateway.listRecordsWhere('qualitySpec', { productId: { eq: String(lot.productId) } }, 100)).filter(isSpecUsable).sort((left, right) => Number(right.version) - Number(left.version))[0];
    const judged = judgeTests(listOf<SpecLimit>(spec?.limits), listOf<TestResult>(lot.testResults));
    const trace = traceLots([lot], lot.id);
    return {
      headline: lot.status === 'QUARANTINE' ? (spec === undefined ? 'This product has no approved quality specification yet.' : 'In quarantine. It cannot be used or billed until quality releases it.') : lot.status === 'RELEASED' ? `${kilos(usableKg(lot))} can still be used.` : (textOf(lot.statusNote) ?? 'Not usable.'),
      facts: facts([['Vendor', nameOf(vendor)], ['Product', nameOf(product, '–')], ['Vendor lot', textOf(lot.supplierLot)], ['Received', `${kilos(lot.receivedKg)} on ${dateOf(lot.receivedOn) ?? '–'}`], ['Accepted', kilos(lot.acceptedKg)], ['Rejected', kilos(lot.rejectedKg)], ['Returned', kilos(lot.returnedKg)], ['Origin', textOf(lot.originPlace)], ['Decided by', textOf(lot.decidedBy)]]),
      checks: judged.lines.map((line): PanelCheck => ({ label: line.label, state: line.outcome === 'PASS' ? 'ok' : line.outcome === 'FAIL' ? 'problem' : 'note', detail: `${line.value ?? 'Not tested'} (limit ${line.limit})` })),
      tables: [{ title: 'Where it went', columns: ['Batch', 'Quantity', 'Customer', 'Dispatch'], rows: trace.uses.map((use) => [use.batch, kilos(use.quantityKg), use.customer ?? '–', use.dispatch ?? '–']) }].filter((table) => table.rows.length > 0),
    };
  },
  qualitySpec: (spec, _context, _today, _vendor, product) => ({
    headline: spec.status === 'APPROVED' && !isSpecUsable(spec) ? 'Edited after approval, so it is not used. Draft a new version.' : spec.status === 'APPROVED' ? 'Lots of this product are judged against these limits.' : spec.status === 'DRAFT' ? 'A draft. Nothing is judged against it yet.' : 'Replaced by a newer version.',
    facts: facts([['Product', nameOf(product, '–')], ['Version', numberOf(spec.version)], ['Market', textOf(spec.market)], ['Approved by', textOf(spec.approvedBy)]]),
    tables: [{ title: 'Limits', columns: ['Test', 'Limit', 'Method', 'Every lot'], rows: listOf<SpecLimit>(spec.limits).map((limit) => [limit.label, `${limit.minimum === null ? '' : `≥ ${limit.minimum} `}${limit.maximum === null ? '' : `≤ ${limit.maximum} `}${limit.expected ?? limit.unit ?? ''}`.trim(), limit.method ?? '–', limit.isRequired ? 'Yes' : 'No']) }],
  }),
  vendorIssue: (issue, _context, _today, vendor) => ({
    headline: textOf(issue.description) ?? 'Issue',
    facts: facts([['Vendor', nameOf(vendor)], ['Severity', selectLabel('vendorIssue', 'severity', issue.severity).label], ['Category', selectLabel('vendorIssue', 'category', issue.category).label], ['Owner', textOf(issue.ownerName)], ['Due', dateOf(issue.dueOn)], ['Done at once', textOf(issue.containment)], ['Cause', textOf(issue.rootCause)], ['Fix', textOf(issue.correctiveAction)], ['Effect', textOf(issue.effectCheck)]]),
    checks: issue.status !== 'CLOSED' && issue.severity !== 'MINOR' ? [{ label: 'New orders', state: 'problem', detail: 'Refused until this is closed' }] : [],
  }),
  vendorAgreement: (agreement, _context, today, vendor) => {
    const alert = agreementAlert(agreement, today);
    const ceiling = numberOf(agreement.ceilingInr);
    return {
      headline: alert?.message ?? (agreement.status === 'DRAFT' ? 'Not signed yet, so no order can draw on it.' : textOf(agreement.decisionNote) ?? 'Nothing to decide now.'),
      facts: facts([['Vendor', nameOf(vendor)], ['Term', `${dateOf(agreement.startsOn) ?? '–'} to ${dateOf(agreement.endsOn) ?? '–'}`], ['Last day for notice', dateOf(agreement.endsOn) === undefined ? undefined : noticeDeadline(String(dateOf(agreement.endsOn)), numberOf(agreement.noticeDays) ?? 0)], ['Renewal', selectLabel('vendorAgreement', 'renewalType', agreement.renewalType).label], ['Decision', selectLabel('vendorAgreement', 'renewalDecision', agreement.renewalDecision).label], ['Decides', textOf(agreement.ownerName)], ['Ordered', `${formatInr(numberOf(agreement.drawnInr) ?? 0)}${ceiling === undefined ? '' : ` of ${formatInr(ceiling)}`}`], ['Signed copy', textOf(agreement.signedReference)], ['Proof of notice', textOf(agreement.noticeProof)]]),
    };
  },
  payeeChange: (change, _context, _today, vendor) => ({
    headline: change.status === 'APPLIED' ? 'Approved by two people and in use.' : change.status === 'REJECTED' ? `Rejected. ${textOf(change.decisionNote) ?? ''}` : 'Payments to this vendor are stopped until this is settled. Call someone you already know there, never the contact in the request.',
    facts: facts([['Vendor', nameOf(vendor)], ['New details', textOf(change.newReference)], ['Request came by', textOf(change.requestSource)], ['Contact in the request', textOf(change.contactInRequest)], ['Contact used for the check', textOf(change.trustedContact)], ['What they confirmed', textOf(change.verificationNote)]]),
  }),
  vendorBill: (bill, _context, _today, vendor) => ({
    headline: textOf(bill.holdReasons) ?? textOf(bill.statusNote) ?? (bill.status === 'PAID' ? `Paid on ${dateOf(bill.paidOn) ?? '–'}.` : 'Matches the order and the accepted goods.'),
    facts: facts([['Vendor', nameOf(vendor)], ['Number', textOf(bill.invoiceNumber)], ['Date', dateOf(bill.billDate)], ['Quantity', kilos(bill.quantityKg)], ['Price per kg', priceOf(bill.pricePerKg)], ['Before tax', priceOf(bill.amount)], ['Tax', priceOf(bill.taxAmount)], ['Payable now', numberOf(bill.payableAmount)], ['Held', numberOf(bill.heldAmount)], ['Paid so far', numberOf(bill.paidAmount)], ['Pay by', dateOf(bill.payBy)], ['Why that date', textOf(bill.payByRule)], ['Approved by', textOf(bill.approvedBy)], ['Payment reference', textOf(bill.paymentReference)]]),
  }),
  vendorScorecard: (card, _context, _today, vendor) => {
    const plan = card.improvementPlan as ImprovementPlan | null;
    return {
      headline: numberOf(card.score) === undefined ? `No total: only ${numberOf(card.coverage) ?? 0}% of the weight has data.` : `${String(card.score)} of 100, ${selectLabel('vendorScorecard', 'band', card.band).label.toLowerCase()}.`,
      facts: facts([['Vendor', nameOf(vendor)], ['Period', `${dateOf(card.periodFrom) ?? '–'} to ${dateOf(card.periodTo) ?? '–'}`], ['Published by', textOf(card.publishedBy)], ['Improvement plan', plan ? `${plan.actions}. Target ${plan.target}, check on ${plan.checkOn}${plan.misses > 0 ? `, missed ${plan.misses} times` : ''}` : undefined]]),
      tables: [
        { title: 'Measures', columns: ['Measure', 'Weight', 'Value', 'Based on'], rows: listOf<Metric>(card.metrics).map((metric) => [metric.label, `${metric.weight}%`, metric.value === null ? 'No data' : `${metric.value}${metric.correctedFrom === undefined ? '' : ` (was ${metric.correctedFrom ?? 'empty'})`}`, metric.detail]) },
        { title: 'Disputes', columns: ['Measure', 'Claim', 'Outcome'], rows: listOf<Record<string, string>>(card.disputes).map((dispute) => [String(dispute.metric), String(dispute.claim), `${String(dispute.status).toLowerCase()}${dispute.grounds === undefined ? '' : `: ${dispute.grounds}`}`]) },
      ].filter((table) => table.rows.length > 0),
    };
  },
};

const STATUS_FIELD: Partial<Record<VendorObjectName, string>> = { vendor: 'identityStatus' };

export const buildRecordPanel = async (objectName: VendorObjectName, recordId: string, context: ActionContext): Promise<RecordPanel | undefined> => {
  const { gateway, now } = context;
  const record = await gateway.findRecord(objectName, recordId);
  if (record === undefined) return undefined;
  const [vendor, product] = await Promise.all([
    objectName === 'vendor' || textOf(record.vendorId) === undefined ? undefined : gateway.findRecord('vendor', String(record.vendorId)),
    textOf(record.productId) === undefined ? undefined : gateway.findRecord('product', String(record.productId)),
  ]);
  const body = await BUILDERS[objectName]?.(record, context, indiaDate(now), vendor, product);
  const actions = changeForms(objectName, record, context);
  const followUps = followUpForms(objectName, record, context);
  const status = record[STATUS_FIELD[objectName] ?? 'status'];

  return {
    objectName,
    recordId,
    version: Number(record.stateVersion ?? 1),
    kindLabel: VENDOR_SCHEMA[objectName].label,
    title: nameOf(record),
    status: status === undefined || status === null ? null : selectLabel(objectName, STATUS_FIELD[objectName] ?? 'status', status),
    headline: body?.headline ?? '',
    facts: body?.facts ?? [],
    checks: body?.checks ?? [],
    tables: body?.tables ?? [],
    text: body?.text ?? null,
    actions,
    followUps,
    mainStep: mainStep(objectName, record, [...actions, ...followUps], now),
    history: listOf<ActionLogEntry>(record.actionLog).slice(-12).reverse().map((entry) => ({ at: entry.at, who: entry.actorName, what: entry.message, reason: entry.reason })),
  };
};
