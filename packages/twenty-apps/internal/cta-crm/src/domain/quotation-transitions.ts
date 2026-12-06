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

const nextRevision = (record: Record<string, unknown>) => ({
  revision: Number(record.revision ?? 1) + 1,
  sentAt: null,
  decidedAt: null,
  lostReason: null,
});

// Spec §2.2: field edits stay separate from send, win, lose and reopen actions.
export const QUOTATION_TRANSITION_POLICY: TransitionPolicy = {
  objectName: 'quotation',
  stageField: 'status',
  versionField: 'stageVersion',
  rulesVersion: 'quotation-2026-12-06',
  rules: [
    {
      from: ['DRAFT'],
      to: 'SENT',
      missingFields: (record) => [
        ...(priceMissing(record) ? ['pricePerKg'] : []),
        ...requireFields(record, ['quantityKg', 'incoterm', 'validUntil', 'paymentTerms']),
      ],
      patch: (_record, _input, now) => ({ sentAt: now.toISOString() }),
    },
    {
      from: ['SENT'],
      to: 'WON',
      patch: (_record, _input, now) => ({ decidedAt: now.toISOString() }),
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
