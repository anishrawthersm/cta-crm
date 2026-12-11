import { DEFAULT_QUOTE_POLICY_SETTINGS, directSendNeedsApproval } from './quote-approval-threshold';
import { quotationTerms, quotationTermsHash } from './quotation-terms';
import { isBlank, requireFields, type TransitionPolicy } from './transition-policy';

const priceMissing = (record: Record<string, unknown>): boolean => {
  const price = record.pricePerKg as { amountMicros?: number | string | null; currencyCode?: string | null } | null;

  return (
    price === null ||
    price === undefined ||
    isBlank(price.currencyCode) ||
    price.amountMicros === null ||
    price.amountMicros === undefined ||
    Number(price.amountMicros) <= 0
  );
};

const sendableFieldsMissing = (record: Record<string, unknown>) => [
  ...(priceMissing(record) ? ['pricePerKg'] : []),
  ...requireFields(record, ['quantityKg', 'incoterm', 'validUntil', 'paymentTerms']),
];

const CLEARED_APPROVAL = { submittedBy: null, approvedBy: null, approvedTermsHash: null };

const nextRevision = (record: Record<string, unknown>) => ({
  revision: Number(record.revision ?? 1) + 1,
  sentAt: null,
  decidedAt: null,
  lostReason: null,
  ...CLEARED_APPROVAL,
});

// Spec §2.2: field edits stay separate from send, win, lose and reopen actions.
export const QUOTATION_TRANSITION_POLICY: TransitionPolicy = {
  objectName: 'quotation',
  stageField: 'status',
  versionField: 'stageVersion',
  rulesVersion: 'quotation-2026-12-08',
  rules: [
    // Direct send only below the workspace approval threshold (application variable).
    {
      from: ['DRAFT'],
      to: 'SENT',
      missingFields: (record, input) => {
        const approval = directSendNeedsApproval(record, input.settings ?? DEFAULT_QUOTE_POLICY_SETTINGS);
        return [...sendableFieldsMissing(record), ...(approval === undefined ? [] : [approval])];
      },
      patch: (_record, _input, now) => ({ sentAt: now.toISOString() }),
    },
    {
      from: ['DRAFT'],
      to: 'PENDING_APPROVAL',
      missingFields: (record) => sendableFieldsMissing(record),
      patch: (_record, input) => ({ submittedBy: input.actor ?? null }),
    },
    {
      from: ['PENDING_APPROVAL'],
      to: 'APPROVED',
      missingFields: (record, input) => (record.submittedBy !== null && record.submittedBy === input.actor ? ['approval by someone other than the submitter'] : []),
      patch: (record, input) => ({ approvedBy: input.actor ?? null, approvedTermsHash: quotationTermsHash(record) }),
    },
    {
      from: ['PENDING_APPROVAL', 'APPROVED'],
      to: 'DRAFT',
      missingFields: (_record, input) => (input.reason?.trim() ? [] : ['reason']),
      patch: () => CLEARED_APPROVAL,
    },
    // An approval covers the exact terms it saw; any edit since then needs a fresh approval.
    {
      from: ['APPROVED'],
      to: 'SENT',
      missingFields: (record) => (record.approvedTermsHash === quotationTermsHash(record) ? [] : ['re-approval (terms changed after approval)']),
      patch: (_record, _input, now) => ({ sentAt: now.toISOString() }),
    },
    {
      from: ['SENT'],
      to: 'WON',
      patch: (record, _input, now) => ({ decidedAt: now.toISOString(), acceptedTerms: quotationTerms(record), acceptedTermsHash: quotationTermsHash(record) }),
    },
    {
      from: ['SENT'],
      to: 'LOST',
      missingFields: (_record, input) => (input.reason?.trim() ? [] : ['reason']),
      patch: (_record, input, now) => ({ decidedAt: now.toISOString(), lostReason: input.reason }),
    },
    {
      from: ['SENT'],
      to: 'EXPIRED',
      patch: (_record, _input, now) => ({ decidedAt: now.toISOString() }),
    },
    // Revising a sent quote or reopening a lost/expired one starts a new revision.
    { from: ['SENT', 'LOST', 'EXPIRED'], to: 'DRAFT', patch: (record) => nextRevision(record) },
  ],
};
