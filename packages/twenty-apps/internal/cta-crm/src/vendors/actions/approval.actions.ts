import { fail } from 'src/domain/command-result';
import type { CrmRecord } from 'src/domain/crm-gateway.type';
import { approvalHash, evaluateRequirements, loadApprovalFacts, missingRequirements, type Waiver } from 'src/vendors/domain/evaluate-approval';
import { addDays, listOf, mapOf, numberOf, sameText, textOf } from 'src/vendors/domain/record-values';
import { rateRisk, RISK_QUESTIONS, type RiskTier } from 'src/vendors/domain/vendor-risk';
import { RISK_LEVELS, SUPPLY_CATEGORIES } from 'src/vendors/schema/vendor-values';

import { invalid, isFailure, noteField, productField, reasonField, required, requireRecord, samePersonRefusal, text, today, vendorField } from './action-helpers';
import type { ActionContext, ActionField, VendorAction } from './vendor-action.types';

export type ExitStep = { code: string; label: string; status: 'OPEN' | 'DONE' | 'NOT_NEEDED'; note: string | null; by: string | null; at: string | null };
export type ExitPlan = { reason: string; lastDay: string; replacement: string; startedBy: string; steps: ExitStep[] };

const EXIT_STEPS: readonly (readonly [string, string])[] = [
  ['OPEN_ORDERS', 'Open orders finished or cancelled'],
  ['STOCK_AND_SAMPLES', 'Rejected stock, samples and packing returned'],
  ['BILLS_AND_CREDITS', 'Bills, credits and advances settled with accounts'],
  ['DOCUMENTS', 'Specifications and confidential papers returned or destroyed'],
  ['ACCESS', 'Shared folders, portals and gate passes withdrawn'],
  ['REPLACEMENT', 'Replacement vendor ready, or not needed'],
];

const scopeFields: ActionField[] = [
  { name: 'category', label: 'Category', type: 'select', options: SUPPLY_CATEGORIES, isRequired: true },
  { name: 'grade', label: 'Grade or specification', type: 'text' },
  { name: 'deliverySite', label: 'Delivery site', type: 'text', isRequired: true },
  { name: 'supplierSite', label: 'Vendor site', type: 'text', help: 'The factory or farm the material comes from' },
  { name: 'purpose', label: 'Why we need this vendor', type: 'longText', isRequired: true },
  { name: 'alternatives', label: 'Alternatives considered', type: 'longText' },
  { name: 'maxOrderInr', label: 'Largest order (INR)', type: 'number', isRequired: true },
  { name: 'capacityKgPerMonth', label: 'Verified capacity (kg a month)', type: 'number' },
];

const riskFields: ActionField[] = [
  { name: 'riskSupply', label: 'If supply stops, how badly does it hurt us?', type: 'select', options: RISK_LEVELS, isRequired: true, prefillFrom: 'riskSupply' },
  { name: 'riskSafety', label: 'How likely is contamination or adulteration?', type: 'select', options: RISK_LEVELS, isRequired: true, prefillFrom: 'riskSafety' },
  { name: 'riskRegulatory', label: 'How strict are the rules for this material?', type: 'select', options: RISK_LEVELS, isRequired: true, prefillFrom: 'riskRegulatory' },
  { name: 'riskReplacement', label: 'How hard is it to replace this vendor?', type: 'select', options: RISK_LEVELS, isRequired: true, prefillFrom: 'riskReplacement' },
];

const loadChecked = async (record: CrmRecord, context: ActionContext) => {
  const facts = await loadApprovalFacts(context.gateway, record, context.now);
  if (facts === undefined) return fail('NOT_FOUND', 'The vendor of this approval was not found');
  const results = evaluateRequirements(facts, today(context));
  return { facts, results, missing: missingRequirements(results) };
};

const describeMissing = (missing: readonly { label: string; detail: string }[]) => missing.map((item) => `${item.label}: ${item.detail}`).join('. ');
const evidenceSummary = (results: readonly { code: string; status: string; detail: string; evidenceIds: string[] }[]) => results.map(({ code, status, detail, evidenceIds }) => ({ code, status, detail, evidenceIds }));

const REVIEWABLE = ['DRAFT', 'IN_REVIEW'];

const isBillSettled = (bill: CrmRecord) => bill.status === 'CANCELLED' || (bill.kind === 'CREDIT_NOTE' ? bill.status === 'APPROVED' : bill.status === 'PAID' && !((numberOf(bill.heldAmount) ?? 0) > 0));

export const APPROVAL_ACTIONS: readonly VendorAction[] = [
  {
    name: 'request-approval',
    label: 'Ask for a vendor approval',
    objectName: 'vendorApproval',
    kind: 'create',
    help: 'One approval covers one product, one delivery site and one vendor site.',
    fields: [vendorField, productField, ...scopeFields],
    run: async ({ input, context }) => {
      const vendor = await requireRecord(context.gateway, 'vendor', input.vendorId, 'Vendor');
      if (isFailure(vendor)) return vendor;
      const product = await requireRecord(context.gateway, 'product', input.productId, 'Product');
      if (isFailure(product)) return product;
      if (context.settings.deliverySites.length > 0 && !context.settings.deliverySites.some((site) => sameText(site, input.deliverySite))) return invalid(`The delivery site must be one of: ${context.settings.deliverySites.join(', ')}`);

      const earlier = (await context.gateway.listRecordsWhere('vendorApproval', { vendorId: { eq: vendor.id } }, 500)).filter(
        (candidate) => candidate.productId === product.id && sameText(candidate.deliverySite, input.deliverySite) && sameText(candidate.supplierSite, input.supplierSite),
      );
      const open = earlier.find((candidate) => candidate.status !== 'CLOSED');
      if (open !== undefined) return invalid(`${String(open.name)} already covers this. Continue with it`, { recordId: open.id });
      const closed = [...earlier].sort((left, right) => String(right.createdAt ?? '').localeCompare(String(left.createdAt ?? '')))[0];

      const label = `${String(vendor.name)} · ${String(product.name)}`;
      return {
        message: `Started an approval for ${label}`,
        create: {
          // A closed approval never comes back to life, so the next one gets the next key.
          key: [vendor.id, product.id, required(input, 'deliverySite').toLowerCase(), (text(input, 'supplierSite') ?? '').toLowerCase(), earlier.length + 1].join(':'),
          label,
          duplicateMessage: 'Someone has just started the same approval',
          data: {
            vendorId: vendor.id,
            productId: product.id,
            status: 'DRAFT',
            buyingEntity: context.settings.buyingEntity,
            ...Object.fromEntries(scopeFields.flatMap(({ name }) => (input[name] === undefined ? [] : [[name, input[name]]]))),
            ...Object.fromEntries(RISK_QUESTIONS.map(([name]) => [name, 'UNKNOWN'])),
            riskTier: 'UNRATED',
            requestedBy: context.actor.id,
            waivers: [],
            manualChecks: [],
            ...(closed === undefined ? {} : { previousApproval: textOf(closed.number) ?? closed.id }),
          },
        },
      };
    },
  },
  {
    name: 'rate-risk',
    label: 'Rate the risk',
    objectName: 'vendorApproval',
    kind: 'change',
    from: REVIEWABLE,
    help: 'The score suggests a tier. You may raise it, never lower it.',
    fields: [
      ...riskFields,
      { name: 'raiseTierTo', label: 'Raise the tier to', type: 'select', options: [['MEDIUM', 'Medium', 'yellow'], ['HIGH', 'High', 'red']] },
      noteField('How the risk is controlled'),
    ],
    run: async ({ record, input }) => {
      const answers = Object.fromEntries(RISK_QUESTIONS.map(([name]) => [name, input[name]]));
      const { score, tier } = rateRisk(answers);
      const order: RiskTier[] = ['LOW', 'MEDIUM', 'HIGH'];
      const raised = input.raiseTierTo as RiskTier | undefined;
      const decided = tier === 'UNRATED' || raised === undefined || order.indexOf(raised) <= order.indexOf(tier) ? tier : raised;
      if (decided !== tier && text(input, 'note') === undefined) return invalid('Say why the tier is raised');
      const isReviewReset = record.status === 'IN_REVIEW' && record.riskTier !== decided;
      return {
        message: decided === 'UNRATED' ? 'Risk stays unrated because an answer is not known' : `Risk rated ${decided.toLowerCase()}${decided === tier ? '' : ` (the score suggests ${tier.toLowerCase()})`}${isReviewReset ? '. Back to draft, because the review was based on another tier' : ''}`,
        reason: text(input, 'note'),
        evidence: { answers, score, suggestedTier: tier, decidedTier: decided },
        patch: { ...answers, riskScore: score, riskTier: decided, riskNote: text(input, 'note') ?? null, ...(isReviewReset ? { status: 'DRAFT', submittedBy: null, submittedAt: null } : {}) },
      };
    },
  },
  {
    name: 'record-outside-check',
    label: 'Record an outside check',
    objectName: 'vendorApproval',
    kind: 'change',
    from: [...REVIEWABLE, 'ACTIVE', 'SUSPENDED'],
    help: 'For example a court or sanctions search. A similar name opens a question; it decides nothing.',
    fields: [
      { name: 'source', label: 'Where you looked', type: 'text', isRequired: true },
      { name: 'searchedFor', label: 'What you searched for', type: 'text', isRequired: true },
      { name: 'outcome', label: 'Outcome', type: 'select', isRequired: true, options: [['CLEAR', 'Nothing found', 'green'], ['POSSIBLE_MATCH', 'Possible match to look into', 'yellow'], ['CONFIRMED_MATCH', 'Confirmed match', 'red']] },
      noteField('What you found'),
    ],
    run: async ({ record, input, context }) => {
      const check = { source: input.source, searchedFor: input.searchedFor, outcome: input.outcome, note: input.note ?? null, by: context.actor.name, at: context.now.toISOString() };
      return { message: `Recorded a check in ${required(input, 'source')}`, evidence: check, patch: { manualChecks: [...listOf(record.manualChecks), check] } };
    },
  },
  {
    name: 'ask-for-waiver',
    label: 'Ask for a waiver',
    objectName: 'vendorApproval',
    kind: 'change',
    from: [...REVIEWABLE, 'ACTIVE'],
    fields: [
      { name: 'code', label: 'Requirement code', type: 'text', isRequired: true, help: 'As shown beside the missing item, for example ORIGIN' },
      reasonField('Why it can wait'),
      { name: 'controls', label: 'What protects us meanwhile', type: 'longText', isRequired: true },
      { name: 'validUntil', label: 'Waived until', type: 'date', isRequired: true },
    ],
    run: async ({ record, input, context }) => {
      const checked = await loadChecked(record, context);
      if (isFailure(checked)) return checked;
      const requirement = checked.results.find((result) => result.code === required(input, 'code').toUpperCase());
      if (requirement === undefined) return invalid('That requirement does not apply to this approval');
      if (!requirement.isWaivable) return invalid(`"${requirement.label}" can never be waived`);
      const validUntil = required(input, 'validUntil');
      if (validUntil <= today(context) || validUntil > addDays(today(context), 90)) return invalid('A waiver lasts at most 90 days from today');
      const waiver: Waiver = { code: requirement.code, reason: required(input, 'reason'), controls: required(input, 'controls'), validUntil, requestedBy: context.actor.id, requestedByName: context.actor.name, approvedBy: null, approvedByName: null, approvedAt: null };
      return { message: `Asked to waive "${requirement.label}" until ${validUntil}`, reason: waiver.reason, evidence: waiver, patch: { waivers: [...listOf<Waiver>(record.waivers).filter((candidate) => candidate.code !== waiver.code || candidate.approvedBy !== null), waiver] } };
    },
  },
  {
    name: 'approve-waiver',
    label: 'Approve a waiver',
    objectName: 'vendorApproval',
    kind: 'change',
    from: [...REVIEWABLE, 'ACTIVE'],
    role: 'approver',
    isAvailable: (record) => listOf<Waiver>(record.waivers).some((waiver) => waiver.approvedBy === null),
    fields: [{ name: 'code', label: 'Requirement code', type: 'text', isRequired: true }, noteField()],
    run: async ({ record, input, context }) => {
      const waivers = listOf<Waiver>(record.waivers);
      const waiver = waivers.find((candidate) => candidate.code === required(input, 'code').toUpperCase() && candidate.approvedBy === null);
      if (waiver === undefined) return invalid('There is no waiver waiting for that requirement');
      const samePerson = samePersonRefusal(context, [waiver.requestedBy], 'asked for this waiver');
      if (samePerson !== undefined) return samePerson;
      const approved: Waiver = { ...waiver, approvedBy: context.actor.id, approvedByName: context.actor.name, approvedAt: context.now.toISOString() };
      return { message: `Waiver for ${waiver.code} approved until ${waiver.validUntil}`, reason: text(input, 'note'), evidence: approved, patch: { waivers: waivers.map((candidate) => (candidate === waiver ? approved : candidate)) } };
    },
  },
  {
    name: 'submit-approval',
    label: 'Send for approval',
    objectName: 'vendorApproval',
    kind: 'change',
    from: ['DRAFT'],
    fields: [noteField('Note for the approver')],
    run: async ({ record, input, context }) => {
      const checked = await loadChecked(record, context);
      if (isFailure(checked)) return checked;
      if (numberOf(record.maxOrderInr) === undefined || textOf(record.deliverySite) === undefined) return fail('MISSING_REQUIRED_FIELDS', 'Set the largest order and the delivery site first');
      const decideBy = addDays(today(context), checked.facts.policy.rules.decideWithinDays);
      return {
        message: checked.missing.length === 0 ? 'Sent for approval. Nothing is missing' : `Sent for approval. Still missing: ${checked.missing.map((item) => item.label).join(', ')}`,
        reason: text(input, 'note'),
        policyKey: checked.facts.policy.key,
        evidence: evidenceSummary(checked.results),
        data: { missing: checked.missing },
        patch: { status: 'IN_REVIEW', submittedBy: context.actor.id, submittedAt: context.now.toISOString(), decideBy, decisionNote: null },
      };
    },
  },
  {
    name: 'return-approval',
    label: 'Send back for changes',
    objectName: 'vendorApproval',
    kind: 'change',
    from: ['IN_REVIEW'],
    role: 'approver',
    fields: [reasonField('What has to change')],
    run: async ({ input, context }) => ({ message: 'Sent back for changes', reason: text(input, 'reason'), patch: { status: 'DRAFT', decisionNote: input.reason, decidedBy: context.actor.name, decidedAt: context.now.toISOString(), submittedBy: null, submittedAt: null, decideBy: null } }),
  },
  {
    name: 'approve-vendor',
    label: 'Approve this vendor',
    objectName: 'vendorApproval',
    kind: 'change',
    from: ['IN_REVIEW'],
    role: 'approver',
    isRisky: true,
    help: 'Orders for this product and site become possible.',
    fields: [{ name: 'validUntil', label: 'Approve until', type: 'date', help: 'Leave empty for the longest time the policy allows' }, noteField()],
    run: async ({ record, input, context }) => {
      const samePerson = samePersonRefusal(context, [record.requestedBy, record.submittedBy], 'asked for this approval');
      if (samePerson !== undefined) return samePerson;
      const checked = await loadChecked(record, context);
      if (isFailure(checked)) return checked;
      if (checked.missing.length > 0) return fail('MISSING_REQUIRED_FIELDS', `Not approved. ${describeMissing(checked.missing)}`, { missing: checked.missing });

      const validFrom = today(context);
      const longest = addDays(validFrom, checked.facts.policy.rules.approvalDays[record.riskTier as 'LOW' | 'MEDIUM' | 'HIGH']);
      const validUntil = text(input, 'validUntil') ?? longest;
      if (validUntil <= validFrom || validUntil > longest) return invalid(`For this risk an approval can last until ${longest} at most`);
      return {
        message: `Approved until ${validUntil}`,
        reason: text(input, 'note'),
        policyKey: checked.facts.policy.key,
        evidence: evidenceSummary(checked.results),
        patch: { status: 'ACTIVE', validFrom, validUntil, policyKey: checked.facts.policy.key, decidedBy: context.actor.name, decidedAt: context.now.toISOString(), decisionNote: text(input, 'note') ?? null, decideBy: null, approvedHash: approvalHash({ ...record, validFrom, validUntil }) },
      };
    },
  },
  {
    name: 'reject-approval',
    label: 'Reject and close',
    objectName: 'vendorApproval',
    kind: 'change',
    from: ['IN_REVIEW'],
    role: 'approver',
    isRisky: true,
    help: 'Final. To try again, start a new approval.',
    fields: [reasonField()],
    run: async ({ input, context }) => ({ message: 'Rejected and closed', reason: text(input, 'reason'), patch: { status: 'CLOSED', decisionNote: input.reason, decidedBy: context.actor.name, decidedAt: context.now.toISOString(), decideBy: null } }),
  },
  {
    name: 'suspend-approval',
    label: 'Suspend',
    objectName: 'vendorApproval',
    kind: 'change',
    from: ['ACTIVE'],
    isRisky: true,
    help: 'New orders under this approval stop. Bills for goods already accepted can still be settled.',
    fields: [reasonField()],
    run: async ({ input }) => ({ message: 'Suspended. New orders under it have stopped', reason: text(input, 'reason'), patch: { status: 'SUSPENDED', decisionNote: input.reason } }),
  },
  {
    name: 'ask-for-renewal',
    label: 'Ask for renewal',
    objectName: 'vendorApproval',
    kind: 'change',
    from: ['ACTIVE'],
    help: 'Orders go on until the current end date.',
    fields: [noteField()],
    run: async ({ input, context }) => ({ message: 'Renewal asked for', reason: text(input, 'note'), patch: { renewalAskedBy: context.actor.id, decideBy: addDays(today(context), 7) } }),
  },
  {
    name: 'renew-approval',
    label: 'Renew the approval',
    objectName: 'vendorApproval',
    kind: 'change',
    from: ['ACTIVE'],
    role: 'approver',
    isAvailable: (record) => textOf(record.renewalAskedBy) !== undefined,
    fields: [noteField()],
    run: async ({ record, input, context }) => {
      if (textOf(record.renewalAskedBy) === undefined) return invalid('Nobody has asked for a renewal');
      const samePerson = samePersonRefusal(context, [record.renewalAskedBy], 'asked for this renewal');
      if (samePerson !== undefined) return samePerson;
      const checked = await loadChecked(record, context);
      if (isFailure(checked)) return checked;
      if (checked.missing.length > 0) return fail('MISSING_REQUIRED_FIELDS', `Not renewed. ${describeMissing(checked.missing)}`, { missing: checked.missing });
      const validFrom = today(context);
      const validUntil = addDays(validFrom, checked.facts.policy.rules.approvalDays[record.riskTier as 'LOW' | 'MEDIUM' | 'HIGH']);
      return {
        message: `Renewed until ${validUntil}`,
        reason: text(input, 'note'),
        policyKey: checked.facts.policy.key,
        evidence: evidenceSummary(checked.results),
        patch: { validFrom, validUntil, renewalAskedBy: null, decideBy: null, policyKey: checked.facts.policy.key, decidedBy: context.actor.name, decidedAt: context.now.toISOString(), approvedHash: approvalHash({ ...record, validFrom, validUntil }) },
      };
    },
  },
  {
    name: 'review-again',
    label: 'Start a fresh review',
    objectName: 'vendorApproval',
    kind: 'change',
    from: ['SUSPENDED', 'ACTIVE'],
    isAvailable: (record) => listOf(mapOf(record.exitPlan).steps).length === 0,
    help: 'The only way back from a suspension. Orders wait until it is approved again.',
    fields: [reasonField('What has changed since')],
    run: async ({ record, input, context }) => listOf(mapOf(record.exitPlan).steps).length > 0 ? invalid('The exit has started. Finish it, then start a new approval') : ({ message: 'Back in draft for a fresh review', reason: text(input, 'reason'), patch: { status: 'DRAFT', requestedBy: context.actor.id, submittedBy: null, submittedAt: null, approvedHash: null, decisionNote: null } }),
  },
  {
    name: 'start-exit',
    label: 'Start the exit',
    objectName: 'vendorApproval',
    kind: 'change',
    from: ['ACTIVE', 'SUSPENDED', 'DRAFT'],
    isRisky: true,
    help: "Other approvals of the same vendor are not touched.",
    fields: [reasonField('Why we are leaving'), { name: 'lastDay', label: 'Last day of supply', type: 'date', isRequired: true }, { name: 'replacement', label: 'Who supplies next', type: 'text', isRequired: true }],
    isAvailable: (record) => listOf(mapOf(record.exitPlan).steps).length === 0,
    run: async ({ record, input, context }) => {
      if (listOf(mapOf(record.exitPlan).steps).length > 0) return invalid('The exit has already started');
      const exitPlan: ExitPlan = { reason: required(input, 'reason'), lastDay: required(input, 'lastDay'), replacement: required(input, 'replacement'), startedBy: context.actor.name, steps: EXIT_STEPS.map(([code, label]) => ({ code, label, status: 'OPEN', note: null, by: null, at: null })) };
      return { message: `Exit started. Last day ${exitPlan.lastDay}`, reason: exitPlan.reason, patch: { exitPlan, status: 'SUSPENDED' } };
    },
  },
  {
    name: 'settle-exit-step',
    label: 'Settle an exit step',
    objectName: 'vendorApproval',
    kind: 'change',
    from: ['SUSPENDED'],
    isAvailable: (record) => listOf(mapOf(record.exitPlan).steps).length > 0,
    fields: [
      { name: 'step', label: 'Step', type: 'select', isRequired: true, options: EXIT_STEPS.map(([code, label]) => [code, label, 'gray'] as const) },
      { name: 'outcome', label: 'Outcome', type: 'select', isRequired: true, options: [['DONE', 'Done', 'green'], ['NOT_NEEDED', 'Not needed', 'gray']] },
      { name: 'proof', label: 'Proof or reason', type: 'longText', isRequired: true },
    ],
    run: async ({ record, input, context }) => {
      const exitPlan = mapOf<unknown>(record.exitPlan) as unknown as ExitPlan;
      if (listOf(exitPlan.steps).length === 0) return invalid('Start the exit first');
      if (input.outcome === 'DONE' && (input.step === 'OPEN_ORDERS' || input.step === 'BILLS_AND_CREDITS')) {
        const orders = await context.gateway.listRecordsWhere('purchaseOrder', { vendorApprovalId: { eq: record.id } }, 500);
        const openOrders = orders.filter((order) => !['RECEIVED', 'CLOSED', 'CANCELLED'].includes(String(order.status)));
        if (input.step === 'OPEN_ORDERS' && openOrders.length > 0) return invalid(`Still open: ${openOrders.map((order) => String(order.number ?? order.name)).join(', ')}`);
        if (input.step === 'BILLS_AND_CREDITS') {
          const bills = (await context.gateway.listRecordsWhere('vendorBill', { vendorId: { eq: String(record.vendorId) } }, 500)).filter((bill) => orders.some((order) => order.id === bill.purchaseOrderId) && !isBillSettled(bill));
          if (bills.length > 0) return invalid(`Bills not settled: ${bills.map((bill) => String(bill.number ?? bill.name)).join(', ')}`);
        }
      }
      const steps = exitPlan.steps.map((step) => (step.code === input.step ? { ...step, status: input.outcome as ExitStep['status'], note: required(input, 'proof'), by: context.actor.name, at: context.now.toISOString() } : step));
      return { message: `${steps.find((step) => step.code === input.step)?.label ?? 'Step'}: ${input.outcome === 'DONE' ? 'done' : 'not needed'}`, reason: text(input, 'proof'), patch: { exitPlan: { ...exitPlan, steps } } };
    },
  },
  {
    name: 'close-approval',
    label: 'Close for good',
    objectName: 'vendorApproval',
    kind: 'change',
    from: ['SUSPENDED', 'DRAFT'],
    role: 'approver',
    isRisky: true,
    help: 'A closed approval never opens again.',
    fields: [reasonField()],
    run: async ({ record, input }) => {
      const steps = listOf<ExitStep>(mapOf(record.exitPlan).steps);
      const wasUsed = textOf(record.validFrom) !== undefined;
      if (wasUsed && steps.length === 0) return invalid('Start the exit first, because this approval has been in use');
      const open = steps.filter((step) => step.status === 'OPEN');
      return open.length > 0 ? invalid(`Settle these first: ${open.map((step) => step.label).join(', ')}`) : { message: 'Closed for good', reason: text(input, 'reason'), patch: { status: 'CLOSED', decisionNote: input.reason } };
    },
  },
];

