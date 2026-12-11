import { createHash } from 'node:crypto';

// Commercial terms an approval or acceptance is bound to (spec §2.2: freeze the accepted revision).
const TERM_FIELDS = ['revision', 'pricePerKg', 'quantityKg', 'moqKg', 'incoterm', 'incotermPlace', 'paymentTerms', 'validUntil', 'leadTimeDays'] as const;

const normalizeMoney = (value: unknown) => {
  const money = value as { amountMicros?: number | string | null; currencyCode?: string | null } | null | undefined;

  return money === null || money === undefined ? null : { amountMicros: money.amountMicros === null || money.amountMicros === undefined ? null : String(money.amountMicros), currencyCode: money.currencyCode ?? null };
};

export const quotationTerms = (record: Record<string, unknown>) =>
  Object.fromEntries(TERM_FIELDS.map((field) => [field, field === 'pricePerKg' ? normalizeMoney(record[field]) : (record[field] ?? null)]));

export const quotationTermsHash = (record: Record<string, unknown>) =>
  createHash('sha256').update(JSON.stringify(quotationTerms(record))).digest('hex');
