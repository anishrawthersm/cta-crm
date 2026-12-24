import { fail } from 'src/domain/command-result';
import type { CrmRecord } from 'src/domain/crm-gateway.type';
import { evaluateRequirements, loadApprovalFacts, missingRequirements } from 'src/vendors/domain/evaluate-approval';
import { dateOf, labelOf, listOf } from 'src/vendors/domain/record-values';
import { measureVendor, openDisputes, scoreMetrics, type Dispute, type ImprovementPlan, type Metric } from 'src/vendors/domain/scorecard';
import { currentPolicy, loadPolicies } from 'src/vendors/domain/vendor-policy';
import { SCORE_BANDS } from 'src/vendors/schema/vendor-values';

import { amount, invalid, isFailure, noteField, required, requireRecord, samePersonRefusal, text, today, vendorField } from './action-helpers';
import { updateSharedRecord } from './run-vendor-action';
import type { ActionContext, ActionField, VendorAction } from './vendor-action.types';

const METRICS = [
  ['QUALITY', 'Accepted quality', 'green'],
  ['DELIVERY', 'On time and complete', 'blue'],
  ['BILLING', 'Correct bills', 'purple'],
  ['DOCUMENTS', 'Documents in order', 'orange'],
  ['ISSUES', 'Few issues', 'red'],
] as const;
const metricField: ActionField = { name: 'metric', label: 'Measure', type: 'select', options: METRICS, isRequired: true };
const bandText = (band: string) => labelOf(SCORE_BANDS, band).toLowerCase();

const scoreBands = async (context: ActionContext) => currentPolicy(await loadPolicies(context.gateway), today(context)).rules.scoreBands;

const measure = async (context: ActionContext, vendorId: string, from: string, to: string) => {
  const { gateway } = context;
  const where = { vendorId: { eq: vendorId } };
  const [lots, orders, bills, issues, approvals] = await Promise.all([
    gateway.listRecordsWhere('materialLot', where, 1000),
    gateway.listRecordsWhere('purchaseOrder', where, 1000),
    gateway.listRecordsWhere('vendorBill', where, 1000),
    gateway.listRecordsWhere('vendorIssue', where, 500),
    gateway.listRecordsWhere('vendorApproval', where, 200),
  ]);
  const active = approvals.filter((approval) => approval.status === 'ACTIVE');
  let approvalsComplete = 0;
  for (const approval of active) {
    const facts = await loadApprovalFacts(gateway, approval, context.now, { useApprovedPolicy: true });
    if (facts !== undefined && missingRequirements(evaluateRequirements(facts, today(context))).filter((missing) => !missing.isEntryOnly).length === 0) approvalsComplete += 1;
  }
  const metrics = measureVendor({ lots, orders, bills, issues, approvalsChecked: active.length, approvalsComplete }, from, to);
  return { metrics, ...scoreMetrics(metrics, await scoreBands(context)) };
};

// Missing data never lifts a stop: only a scorecard with a full result can.
const publishToVendor = async (context: ActionContext, vendorId: string, card: { score: number | null; band: string; periodTo: string }) => {
  await updateSharedRecord(context.gateway, 'vendor', vendorId, (vendor) => {
    if ((dateOf(vendor.scoreAsOf) ?? '0000-01-01') > card.periodTo) return undefined;
    if (vendor.scoreBand === 'STOP' && card.band === 'NOT_ENOUGH_DATA') return undefined;
    return { score: card.score, scoreBand: card.band, scoreAsOf: card.periodTo };
  });
};

const metricsOf = (record: CrmRecord) => listOf<Metric>(record.metrics);
const planOf = (record: CrmRecord) => (record.improvementPlan as ImprovementPlan | null) ?? undefined;

export const SCORECARD_ACTIONS: readonly VendorAction[] = [
  {
    name: 'draft-scorecard',
    label: 'Work out a scorecard',
    objectName: 'vendorScorecard',
    kind: 'create',
    help: 'Built from lots, orders, bills, documents and issues. No total appears while a measure has no data.',
    fields: [vendorField, { name: 'periodFrom', label: 'From', type: 'date', isRequired: true }, { name: 'periodTo', label: 'To', type: 'date', isRequired: true }],
    run: async ({ input, context }) => {
      const vendor = await requireRecord(context.gateway, 'vendor', input.vendorId, 'Vendor');
      if (isFailure(vendor)) return vendor;
      const [from, to] = [required(input, 'periodFrom'), required(input, 'periodTo')];
      if (to < from) return invalid('The period ends before it starts');
      if (to > today(context)) return invalid('The period has not ended yet');
      const result = await measure(context, vendor.id, from, to);
      return {
        message: result.score === null ? `Not enough data for a score: ${result.coverage}% of the weight is known` : `Score ${result.score}, ${bandText(result.band)}`,
        data: result,
        create: { key: `scorecard:${vendor.id}:${from}:${to}`, duplicateMessage: 'There is already a scorecard for this period', label: `${String(vendor.name)} · ${from} to ${to}`, data: { status: 'DRAFT', vendorId: vendor.id, periodFrom: from, periodTo: to, ...result, disputes: [], draftedBy: context.actor.id } },
      };
    },
  },
  {
    name: 'refresh-scorecard',
    label: 'Work it out again',
    objectName: 'vendorScorecard',
    kind: 'change',
    from: ['DRAFT'],
    fields: [],
    run: async ({ record, context }) => {
      const result = await measure(context, String(record.vendorId), String(dateOf(record.periodFrom)), String(dateOf(record.periodTo)));
      return { message: result.score === null ? `Still not enough data: ${result.coverage}% of the weight is known` : `Score ${result.score}, ${bandText(result.band)}`, data: result, patch: { ...result, draftedBy: context.actor.id } };
    },
  },
  {
    name: 'publish-scorecard',
    label: 'Publish the scorecard',
    objectName: 'vendorScorecard',
    kind: 'change',
    from: ['DRAFT'],
    role: 'approver',
    isRisky: true,
    help: 'A "stop" band blocks new orders. A good score never replaces a missing document.',
    fields: [noteField()],
    run: async ({ record, input, context }) => {
      const samePerson = samePersonRefusal(context, [record.draftedBy], 'worked out this scorecard');
      if (samePerson !== undefined) return samePerson;
      return {
        message: record.score === null || record.score === undefined ? 'Scorecard published without a total' : `Published: ${String(record.score)}, ${bandText(String(record.band))}`,
        reason: text(input, 'note'),
        evidence: { metrics: metricsOf(record) },
        patch: { status: 'PUBLISHED', publishedBy: context.actor.name },
        after: async () => publishToVendor(context, String(record.vendorId), { score: (record.score as number | null) ?? null, band: String(record.band), periodTo: String(dateOf(record.periodTo)) }),
      };
    },
  },
  {
    name: 'dispute-measure',
    label: 'Record a dispute',
    objectName: 'vendorScorecard',
    kind: 'change',
    from: ['PUBLISHED'],
    fields: [metricField, { name: 'claim', label: 'What the vendor says', type: 'longText', isRequired: true }],
    run: async ({ record, input, context }) => {
      if (openDisputes(record).some((dispute) => dispute.metric === input.metric)) return invalid('This measure already has an open dispute');
      const disputes = listOf<Dispute>(record.disputes);
      const dispute: Dispute = { id: `D${disputes.length + 1}`, metric: required(input, 'metric'), claim: required(input, 'claim'), status: 'OPEN', raisedAt: context.now.toISOString() };
      return { message: `Dispute on ${labelOf(METRICS, dispute.metric).toLowerCase()} recorded`, reason: dispute.claim, patch: { disputes: [...disputes, dispute] } };
    },
  },
  {
    name: 'settle-measure',
    label: 'Settle a dispute',
    objectName: 'vendorScorecard',
    kind: 'change',
    from: ['PUBLISHED'],
    role: 'approver',
    isAvailable: (record) => openDisputes(record).length > 0,
    fields: [metricField, { name: 'corrected', label: 'Corrected value (0 to 100)', type: 'number', help: 'Leave empty to keep the value' }, { name: 'grounds', label: 'Evidence and reason', type: 'longText', isRequired: true }],
    run: async ({ record, input, context }) => {
      const open = openDisputes(record).find((dispute) => dispute.metric === input.metric);
      if (open === undefined) return invalid('There is no open dispute on this measure');
      const corrected = amount(input, 'corrected');
      if (corrected !== undefined && corrected > 100) return invalid('The value goes up to 100');
      const original = metricsOf(record).find((metric) => metric.code === open.metric)?.value ?? null;
      const settle = (dispute: Dispute): Dispute => (dispute.id !== open.id ? dispute : { ...dispute, status: corrected === undefined ? 'UPHELD' : 'CORRECTED', original, ...(corrected === undefined ? {} : { corrected }), grounds: required(input, 'grounds'), decidedBy: context.actor.name });
      const disputes = listOf<Dispute>(record.disputes).map(settle);
      if (corrected === undefined) return { message: 'The value stays', reason: text(input, 'grounds'), patch: { disputes } };
      const metrics = metricsOf(record).map((metric) => (metric.code === open.metric ? { ...metric, value: corrected, correctedFrom: original } : metric));
      const result = scoreMetrics(metrics, await scoreBands(context));
      return {
        message: `Corrected from ${original ?? 'no value'} to ${corrected}. The score is now ${result.score ?? 'withheld'}`,
        reason: text(input, 'grounds'),
        evidence: { original, corrected },
        patch: { disputes, metrics, ...result },
        after: async () => publishToVendor(context, String(record.vendorId), { ...result, periodTo: String(dateOf(record.periodTo)) }),
      };
    },
  },
  {
    name: 'plan-improvement',
    label: 'Agree an improvement plan',
    objectName: 'vendorScorecard',
    kind: 'change',
    from: ['PUBLISHED'],
    fields: [metricField, { name: 'target', label: 'Target (0 to 100)', type: 'number', isRequired: true }, { name: 'actions', label: 'What will be done', type: 'longText', isRequired: true }, { name: 'ownerName', label: 'Owner', type: 'text', isRequired: true }, { name: 'checkOn', label: 'Check on', type: 'date', isRequired: true }],
    run: async ({ record, input, context }) => {
      const cards = await context.gateway.listRecordsWhere('vendorScorecard', { vendorId: { eq: String(record.vendorId) } }, 200);
      const open = cards.find((card) => planOf(card)?.status === 'OPEN' && planOf(card)?.metric === input.metric);
      if (open !== undefined) return invalid(`There is already an open plan for this measure on ${String(open.name)}`);
      if (planOf(record)?.status === 'OPEN') return invalid('This scorecard already has an open plan');
      const plan: ImprovementPlan = { metric: required(input, 'metric'), baseline: metricsOf(record).find((metric) => metric.code === input.metric)?.value ?? null, target: amount(input, 'target') as number, actions: required(input, 'actions'), ownerName: required(input, 'ownerName'), checkOn: required(input, 'checkOn'), misses: 0, status: 'OPEN', checks: [] };
      if (plan.target > 100 || (plan.baseline !== null && plan.target <= plan.baseline)) return invalid(`The target must be above ${plan.baseline ?? 0} and at most 100`);
      return { message: `Improvement plan agreed. Check on ${plan.checkOn}`, patch: { improvementPlan: plan } };
    },
  },
  {
    name: 'check-improvement',
    label: 'Check the improvement',
    objectName: 'vendorScorecard',
    kind: 'change',
    from: ['PUBLISHED'],
    isAvailable: (record) => planOf(record)?.status === 'OPEN',
    fields: [{ name: 'value', label: 'Value now (0 to 100)', type: 'number', isRequired: true }, { name: 'nextCheckOn', label: 'Next check, if missed', type: 'date' }],
    run: async ({ record, input, context }) => {
      const plan = planOf(record);
      if (plan?.status !== 'OPEN') return invalid('There is no open improvement plan');
      const value = amount(input, 'value') as number;
      const isMet = value >= plan.target;
      if (!isMet && text(input, 'nextCheckOn') === undefined) return fail('MISSING_REQUIRED_FIELDS', 'The target is missed. Give the next check date');
      const misses = plan.misses + (isMet ? 0 : 1);
      const improvementPlan: ImprovementPlan = { ...plan, misses, status: isMet ? 'MET' : 'OPEN', checkOn: isMet ? plan.checkOn : required(input, 'nextCheckOn'), checks: [...plan.checks, { on: today(context), value, outcome: isMet ? 'MET' : 'MISSED' }] };
      return { message: isMet ? `Target of ${plan.target} met` : misses > 1 ? `Missed ${misses} times. Consider suspending the approval` : `Target of ${plan.target} missed. Next check on ${improvementPlan.checkOn}`, patch: { improvementPlan } };
    },
  },
];

