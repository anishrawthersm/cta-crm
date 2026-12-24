import type { CrmRecord } from 'src/domain/crm-gateway.type';
import { evaluateRequirements, loadApprovalFacts, missingRequirements } from 'src/vendors/domain/evaluate-approval';
import { currentPolicy, loadPolicies, policyProblems, policyRulesHash, type PolicyRules } from 'src/vendors/domain/vendor-policy';

import { invalid, reasonField, required, samePersonRefusal, text, today } from './action-helpers';
import type { ActionContext, VendorAction } from './vendor-action.types';

type SimulatedChange = { approvalId: string; approval: string; riskTier: string; newlyMissing: string[]; noLongerMissing: string[] };

// Runs the draft over live approvals and lists only those whose result would change.
export const simulatePolicy = async (rules: PolicyRules, context: ActionContext): Promise<SimulatedChange[]> => {
  const approvals = (await context.gateway.listRecords('vendorApproval', 2000)).filter((approval) => approval.status === 'ACTIVE' || approval.status === 'IN_REVIEW');
  const changes: SimulatedChange[] = [];
  for (const approval of approvals) {
    const facts = await loadApprovalFacts(context.gateway, approval, context.now);
    if (facts === undefined) continue;
    const labels = (candidate: PolicyRules) => missingRequirements(evaluateRequirements({ ...facts, policy: { ...facts.policy, rules: candidate } }, today(context))).map((item) => item.label);
    const before = labels(facts.policy.rules);
    const after = labels(rules);
    const newlyMissing = after.filter((label) => !before.includes(label));
    const noLongerMissing = before.filter((label) => !after.includes(label));
    if (newlyMissing.length + noLongerMissing.length > 0) changes.push({ approvalId: approval.id, approval: String(approval.name), riskTier: String(approval.riskTier), newlyMissing, noLongerMissing });
  }
  return changes;
};

const parseRules = (raw: string): PolicyRules | undefined => {
  try {
    return JSON.parse(raw) as PolicyRules;
  } catch {
    return undefined;
  }
};

const simulationOf = (record: CrmRecord) => record.simulation as { rulesHash?: string; changes?: SimulatedChange[] } | null | undefined;

export const POLICY_ACTIONS: readonly VendorAction[] = [
  {
    name: 'draft-policy',
    label: 'Draft a new policy',
    objectName: 'vendorPolicy',
    kind: 'create',
    help: 'Starts from the policy in force.',
    fields: [{ name: 'changeNote', label: 'What will change', type: 'longText', isRequired: true }],
    run: async ({ input, context }) => {
      const records = await loadPolicies(context.gateway);
      const openDraft = records.find((record) => record.status === 'DRAFT');
      if (openDraft !== undefined) return invalid(`${String(openDraft.name)} is still a draft. Finish it first`, { recordId: openDraft.id });
      const version = Math.max(0, ...records.map((record) => Number(record.version ?? 0))) + 1;
      const rules = currentPolicy(records, today(context)).rules;
      return { message: `Drafted policy version ${version}`, reason: text(input, 'changeNote'), create: { key: `vendor-policy@${version}`, label: `Vendor policy version ${version}`, data: { version, status: 'DRAFT', rules, rulesHash: policyRulesHash(rules), changeNote: input.changeNote, draftedBy: context.actor.id } } };
    },
  },
  {
    name: 'edit-policy',
    label: 'Replace the rules',
    objectName: 'vendorPolicy',
    kind: 'change',
    from: ['DRAFT'],
    fields: [{ name: 'rules', label: 'Rules (JSON)', type: 'longText', isRequired: true, prefillFrom: 'rules', maxLength: 60_000, help: 'Every rule set is checked before it is saved.' }],
    run: async ({ input, context }) => {
      const rules = parseRules(required(input, 'rules'));
      const problems = policyProblems(rules);
      if (rules === undefined || problems.length > 0) return invalid(`The rules were not saved. ${problems.join('. ')}`, { problems });
      return { message: 'Rules saved', patch: { rules, rulesHash: policyRulesHash(rules), simulation: null, draftedBy: context.actor.id } };
    },
  },
  {
    name: 'try-policy',
    label: 'See what would change',
    objectName: 'vendorPolicy',
    kind: 'change',
    from: ['DRAFT'],
    fields: [],
    run: async ({ record, context }) => {
      const changes = await simulatePolicy(record.rules as PolicyRules, context);
      return { message: changes.length === 0 ? 'No current approval would change' : `${changes.length} current ${changes.length === 1 ? 'approval' : 'approvals'} would change`, data: { changes }, patch: { simulation: { rulesHash: policyRulesHash(record.rules), at: context.now.toISOString(), changes } } };
    },
  },
  {
    name: 'publish-policy',
    label: 'Publish the policy',
    objectName: 'vendorPolicy',
    kind: 'change',
    from: ['DRAFT'],
    role: 'approver',
    isRisky: true,
    help: 'Earlier decisions keep the version they were made under.',
    fields: [{ name: 'effectiveFrom', label: 'In force from', type: 'date', isRequired: true }, reasonField('Why it is right to publish')],
    run: async ({ record, input, context }) => {
      const samePerson = samePersonRefusal(context, [record.draftedBy], 'drafted this policy');
      if (samePerson !== undefined) return samePerson;
      const problems = policyProblems(record.rules);
      if (problems.length > 0) return invalid(problems.join('. '), { problems });
      const hash = policyRulesHash(record.rules);
      if (simulationOf(record)?.rulesHash !== hash) return invalid('Use "See what would change" on these exact rules first');
      if (required(input, 'effectiveFrom') < today(context)) return invalid('A policy cannot start in the past');
      return { message: `Published version ${String(record.version)}, in force from ${required(input, 'effectiveFrom')}`, reason: text(input, 'reason'), evidence: { rulesHash: hash, changes: simulationOf(record)?.changes ?? [] }, patch: { status: 'PUBLISHED', rulesHash: hash, effectiveFrom: input.effectiveFrom, publishedBy: context.actor.name, publishedAt: context.now.toISOString() } };
    },
  },
];

