import { isSameContact, maskedReferenceProblem, OPEN_PAYEE_STATUSES } from 'src/vendors/domain/payee';
import { textOf } from 'src/vendors/domain/record-values';

import { invalid, isFailure, noteField, reasonField, required, requireRecord, samePersonRefusal, text, vendorField } from './action-helpers';
import { updateSharedRecord } from './run-vendor-action';
import type { VendorAction } from './vendor-action.types';

export const PAYEE_ACTIONS: readonly VendorAction[] = [
  {
    name: 'request-payee-change',
    label: 'Enter new bank details to check',
    objectName: 'payeeChange',
    kind: 'create',
    help: 'Payments to the vendor stop until the change is settled.',
    fields: [
      vendorField,
      { name: 'newReference', label: 'Bank and last four digits', type: 'text', isRequired: true, help: 'For example: State Bank, ending 4321. Never the full number' },
      { name: 'requestSource', label: 'How the request came', type: 'text', isRequired: true, help: 'For example: email of 3 January' },
      { name: 'contactInRequest', label: 'Phone or email in that request', type: 'text', isRequired: true, help: 'The check must use a different one' },
    ],
    run: async ({ input, context }) => {
      const { gateway } = context;
      const vendor = await requireRecord(gateway, 'vendor', input.vendorId, 'Vendor');
      if (isFailure(vendor)) return vendor;
      const problem = maskedReferenceProblem(required(input, 'newReference'));
      if (problem !== undefined) return invalid(problem);
      const open = (await gateway.listRecordsWhere('payeeChange', { vendorId: { eq: vendor.id } }, 200)).find((change) => OPEN_PAYEE_STATUSES.includes(String(change.status)));
      if (open !== undefined) return invalid(`${String(open.number)} is still being checked for this vendor`);
      return {
        message: `Change of bank details for ${String(vendor.name)} entered. Payments are stopped until it is settled`,
        create: { label: `${String(vendor.name)} · ${required(input, 'newReference')}`, data: { status: 'REQUESTED', vendorId: vendor.id, newReference: input.newReference, requestSource: input.requestSource, contactInRequest: input.contactInRequest, requestedBy: context.actor.id } },
        after: async () => {
          await updateSharedRecord(gateway, 'vendor', vendor.id, (current) => (current.payeeStatus === 'ON_HOLD' ? undefined : { payeeStatus: 'ON_HOLD' }));
        },
      };
    },
  },
  {
    name: 'confirm-payee',
    label: 'Record the call-back check',
    objectName: 'payeeChange',
    kind: 'change',
    from: ['REQUESTED'],
    role: 'finance',
    help: 'Call or meet someone you already know there. Do not use a number or email from the request.',
    fields: [
      { name: 'trustedContact', label: 'Phone or email you used', type: 'text', isRequired: true },
      { name: 'knownFrom', label: 'Where you had it from before', type: 'text', isRequired: true, help: 'For example: the signed agreement of 2025' },
      { name: 'verificationNote', label: 'Who confirmed it, and what they said', type: 'longText', isRequired: true },
    ],
    run: async ({ record, input, context }) => {
      const samePerson = samePersonRefusal(context, [record.requestedBy], 'entered this change');
      if (samePerson !== undefined) return samePerson;
      if (isSameContact(required(input, 'trustedContact'), String(record.contactInRequest))) return invalid('That contact came with the request itself. Use one you had before');
      const problem = maskedReferenceProblem(required(input, 'verificationNote').replace(required(input, 'trustedContact'), ''));
      if (problem !== undefined) return invalid('Leave long numbers out of the note');
      return { message: 'Call-back check recorded. Two finance approvals are needed', reason: text(input, 'verificationNote'), evidence: { knownFrom: input.knownFrom }, patch: { status: 'VERIFIED', trustedContact: `${required(input, 'trustedContact')} (${required(input, 'knownFrom')})`, verificationNote: input.verificationNote, verifiedBy: context.actor.id } };
    },
  },
  {
    name: 'approve-payee',
    label: 'Approve the new bank details',
    objectName: 'payeeChange',
    kind: 'change',
    from: ['VERIFIED', 'FIRST_APPROVED'],
    role: 'finance',
    isRisky: true,
    fields: [noteField()],
    run: async ({ record, input, context }) => {
      const samePerson = samePersonRefusal(context, [record.requestedBy], 'entered this change') ?? (record.status === 'FIRST_APPROVED' ? samePersonRefusal(context, [record.firstApprovalBy], 'gave the first approval') : undefined);
      if (samePerson !== undefined) return samePerson;
      if (record.status === 'VERIFIED') return { message: 'First approval given. Someone else in finance gives the second', reason: text(input, 'note'), patch: { status: 'FIRST_APPROVED', firstApprovalBy: context.actor.id } };
      return {
        message: `New bank details approved: ${String(record.newReference)}`,
        reason: text(input, 'note'),
        patch: { status: 'APPLIED', secondApprovalBy: context.actor.id },
        after: async () => {
          await updateSharedRecord(context.gateway, 'vendor', String(record.vendorId), (vendor) =>
            vendor.payeeStatus === 'VERIFIED' && vendor.payeeReference === record.newReference ? undefined : { payeeStatus: 'VERIFIED', payeeReference: record.newReference, payeeVerifiedAt: context.now.toISOString() },
          );
        },
      };
    },
  },
  {
    name: 'reject-payee',
    label: 'Reject the change',
    objectName: 'payeeChange',
    kind: 'change',
    from: ['REQUESTED', 'VERIFIED', 'FIRST_APPROVED'],
    role: 'finance',
    help: 'The earlier bank details stay.',
    fields: [reasonField()],
    run: async ({ record, input, context }) => ({
      message: 'Change of bank details rejected',
      reason: text(input, 'reason'),
      patch: { status: 'REJECTED', decisionNote: input.reason },
      after: async () => {
        await updateSharedRecord(context.gateway, 'vendor', String(record.vendorId), (vendor) => (vendor.payeeStatus !== 'ON_HOLD' ? undefined : { payeeStatus: textOf(vendor.payeeReference) === undefined ? 'NOT_SET' : 'VERIFIED' }));
      },
    }),
  },
];
