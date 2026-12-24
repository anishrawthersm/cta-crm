import type { CrmRecord } from 'src/domain/crm-gateway.type';
import { agreementHash, noticeDeadline } from 'src/vendors/domain/agreement';
import { dateOf, labelOf, numberOf, sameText, textOf } from 'src/vendors/domain/record-values';
import { RENEWAL_DECISIONS, RENEWAL_TYPES } from 'src/vendors/schema/vendor-values';

import { amount, invalid, isFailure, reasonField, required, requireRecord, text, today, vendorField } from './action-helpers';
import type { ActionField, VendorAction } from './vendor-action.types';

const termFields: ActionField[] = [
  { name: 'startsOn', label: 'Starts on', type: 'date', isRequired: true, prefillFrom: 'startsOn' },
  { name: 'endsOn', label: 'Ends on', type: 'date', isRequired: true, prefillFrom: 'endsOn' },
  { name: 'noticeDays', label: 'Notice (days)', type: 'number', isRequired: true, prefillFrom: 'noticeDays' },
  { name: 'renewalType', label: 'Renewal', type: 'select', options: RENEWAL_TYPES, isRequired: true, prefillFrom: 'renewalType' },
  { name: 'paymentDays', label: 'Payment days', type: 'number', prefillFrom: 'paymentDays' },
  { name: 'ceilingInr', label: 'Most to be ordered (INR)', type: 'number', prefillFrom: 'ceilingInr' },
  { name: 'ownerName', label: 'Who decides on renewal', type: 'text', isRequired: true, prefillFrom: 'ownerName' },
];

const termsFrom = (input: Record<string, unknown>) => {
  const terms = Object.fromEntries(termFields.map(({ name }) => [name, input[name] ?? null]));
  const deadline = noticeDeadline(String(input.endsOn), Number(input.noticeDays));
  const problem = String(input.endsOn) <= String(input.startsOn) ? 'The agreement ends before it starts' : deadline < String(input.startsOn) ? 'The notice is longer than the agreement' : undefined;
  return { problem, terms: { ...terms, noticeDeadline: deadline } };
};

const deadlineOf = (record: CrmRecord) => noticeDeadline(String(dateOf(record.endsOn)), numberOf(record.noticeDays) ?? 0);

export const AGREEMENT_ACTIONS: readonly VendorAction[] = [
  {
    name: 'start-agreement',
    label: 'Add an agreement',
    objectName: 'vendorAgreement',
    kind: 'create',
    fields: [vendorField, { name: 'subject', label: 'What it covers', type: 'text', isRequired: true }, ...termFields, { name: 'amends', label: 'Changes this earlier agreement', type: 'text', help: 'Its number, such as AG-2027-0001' }],
    run: async ({ input, context }) => {
      const vendor = await requireRecord(context.gateway, 'vendor', input.vendorId, 'Vendor');
      if (isFailure(vendor)) return vendor;
      const { problem, terms } = termsFrom(input);
      if (problem !== undefined) return invalid(problem);
      const amends = text(input, 'amends');
      if (amends !== undefined) {
        const earlier = (await context.gateway.listRecordsWhere('vendorAgreement', { vendorId: { eq: vendor.id } }, 200)).find((agreement) => sameText(agreement.number, amends));
        if (earlier === undefined) return invalid(`There is no agreement ${amends} with ${String(vendor.name)}`);
      }
      return { message: `Agreement drafted. Notice would be due by ${terms.noticeDeadline}`, create: { label: `${String(vendor.name)} · ${required(input, 'subject')}`, data: { ...terms, vendorId: vendor.id, status: 'DRAFT', drawnInr: 0, draws: {}, renewalDecision: 'PENDING', amends: amends ?? null } } };
    },
  },
  {
    name: 'edit-agreement',
    label: 'Change the draft',
    objectName: 'vendorAgreement',
    kind: 'change',
    from: ['DRAFT'],
    fields: termFields,
    run: async ({ input }) => {
      const { problem, terms } = termsFrom(input);
      return problem === undefined ? { message: 'Draft agreement changed', patch: terms } : invalid(problem);
    },
  },
  {
    name: 'record-signing',
    label: 'Record that it is signed',
    objectName: 'vendorAgreement',
    kind: 'change',
    from: ['DRAFT'],
    role: 'approver',
    isRisky: true,
    help: 'Orders can draw on it from now on. Nothing is signed here.',
    fields: [{ name: 'signedOn', label: 'Signed on', type: 'date', isRequired: true }, { name: 'signedReference', label: 'Where the signed copy is', type: 'text', isRequired: true }],
    run: async ({ record, input, context }) => {
      if (required(input, 'signedOn') > today(context)) return invalid('It cannot have been signed in the future');
      const { problem } = termsFrom(record);
      if (problem !== undefined) return invalid(problem);
      return { message: `Agreement signed on ${required(input, 'signedOn')}`, evidence: { terms: agreementHash(record), signedReference: input.signedReference }, patch: { status: 'EXECUTED', signedReference: `${required(input, 'signedReference')} (${required(input, 'signedOn')})`, signedHash: agreementHash(record), noticeDeadline: deadlineOf(record) } };
    },
  },
  {
    name: 'decide-renewal',
    label: 'Decide on renewal',
    objectName: 'vendorAgreement',
    kind: 'change',
    from: ['EXECUTED'],
    role: 'approver',
    isRisky: true,
    help: 'A decision is not a notice. Give the notice yourself and record its proof.',
    fields: [{ name: 'decision', label: 'Decision', type: 'select', options: RENEWAL_DECISIONS.filter(([value]) => value !== 'PENDING'), isRequired: true }, reasonField()],
    run: async ({ record, input, context }) => {
      const vendor = await context.gateway.findRecord('vendor', String(record.vendorId));
      const issues = (await context.gateway.listRecordsWhere('vendorIssue', { vendorId: { eq: String(record.vendorId) } }, 500)).filter((issue) => issue.status !== 'CLOSED');
      const decision = required(input, 'decision');
      return {
        message: decision === 'RENEW' ? 'Decided to renew' : `Decided: ${labelOf(RENEWAL_DECISIONS, decision).toLowerCase()}. Notice still has to be given by ${deadlineOf(record)}`,
        reason: text(input, 'reason'),
        evidence: { score: vendor?.score ?? null, scoreBand: vendor?.scoreBand ?? null, openIssues: issues.map((issue) => issue.number), drawnInr: record.drawnInr ?? 0 },
        patch: { renewalDecision: decision, decisionNote: input.reason },
      };
    },
  },
  {
    name: 'record-notice',
    label: 'Record the notice given',
    objectName: 'vendorAgreement',
    kind: 'change',
    from: ['EXECUTED'],
    fields: [{ name: 'givenOn', label: 'Given on', type: 'date', isRequired: true }, { name: 'proof', label: 'Proof of delivery', type: 'text', isRequired: true, help: 'For example: courier number or their written reply' }],
    run: async ({ record, input, context }) => {
      if (record.renewalDecision !== 'EXIT' && record.renewalDecision !== 'RENEGOTIATE') return invalid('Decide to exit or renegotiate first');
      if (required(input, 'givenOn') > today(context)) return invalid('The notice is dated in the future');
      const deadline = deadlineOf(record);
      const isLate = required(input, 'givenOn') > deadline;
      return { message: isLate ? `Notice recorded, but it was due by ${deadline}. Take legal advice on whether it counts` : 'Notice recorded in time', evidence: { deadline, isLate }, patch: { status: 'NOTICE_GIVEN', noticeProof: `${required(input, 'proof')} (${required(input, 'givenOn')})` } };
    },
  },
  {
    name: 'extend-agreement',
    label: 'Record the renewal',
    objectName: 'vendorAgreement',
    kind: 'change',
    from: ['EXECUTED', 'NOTICE_GIVEN'],
    role: 'approver',
    fields: [{ name: 'endsOn', label: 'New end date', type: 'date', isRequired: true }, { name: 'ceilingInr', label: 'New ceiling (INR), counted from the first order', type: 'number' }, { name: 'signedReference', label: 'Where the signed renewal is', type: 'text', isRequired: true }],
    run: async ({ record, input }) => {
      if (textOf(record.signedHash) !== agreementHash(record)) return invalid('The agreement was edited after signing. Correct it first');
      if (required(input, 'endsOn') <= String(dateOf(record.endsOn))) return invalid(`It already runs until ${String(dateOf(record.endsOn))}`);
      const next = { ...record, endsOn: input.endsOn, ceilingInr: amount(input, 'ceilingInr') ?? record.ceilingInr };
      return { message: `Agreement runs until ${required(input, 'endsOn')}`, evidence: { before: { endsOn: dateOf(record.endsOn), ceilingInr: record.ceilingInr ?? null } }, patch: { status: 'EXECUTED', endsOn: next.endsOn, ceilingInr: next.ceilingInr ?? null, signedHash: agreementHash(next), signedReference: input.signedReference, noticeDeadline: deadlineOf(next), renewalDecision: 'PENDING', decisionNote: null, noticeProof: null } };
    },
  },
  {
    name: 'end-agreement',
    label: 'Mark it as ended',
    objectName: 'vendorAgreement',
    kind: 'change',
    from: ['DRAFT', 'EXECUTED', 'NOTICE_GIVEN'],
    role: 'approver',
    fields: [reasonField()],
    run: async ({ input }) => ({ message: 'Agreement ended. New orders cannot draw on it', reason: text(input, 'reason'), patch: { status: 'ENDED', decisionNote: input.reason } }),
  },
];

