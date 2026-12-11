export type QuotePolicySettings = {
  // INR value at or above which a quote must be approved before it is sent. 0 = every quote.
  approvalThresholdInr: number;
  fxRatesToInr: Readonly<Record<string, number>>;
};

// Pending Anish's decision, every quote needs approval (threshold 0).
export const DEFAULT_QUOTE_POLICY_SETTINGS: QuotePolicySettings = { approvalThresholdInr: 0, fxRatesToInr: { INR: 1 } };

export const quoteValueInr = (record: Record<string, unknown>, fxRatesToInr: Readonly<Record<string, number>>): number | undefined => {
  const price = record.pricePerKg as { amountMicros?: number | string | null; currencyCode?: string | null } | null | undefined;
  const rate = price?.currencyCode === 'INR' ? 1 : price?.currencyCode ? fxRatesToInr[price.currencyCode] : undefined;
  const quantity = Number(record.quantityKg ?? 0);

  return rate === undefined || quantity <= 0 ? undefined : (Number(price?.amountMicros ?? 0) / 1_000_000) * quantity * rate;
};

// Returns why a direct Draft → Sent needs approval, or undefined when it may be sent directly.
export const directSendNeedsApproval = (record: Record<string, unknown>, settings: QuotePolicySettings): string | undefined => {
  if (settings.approvalThresholdInr <= 0) {
    return 'approval (every quote needs approval until a threshold is set)';
  }

  const value = quoteValueInr(record, settings.fxRatesToInr);

  if (value === undefined) {
    return 'approval (no FX rate to value this quote in INR)';
  }

  return value >= settings.approvalThresholdInr
    ? `approval (value ₹${Math.round(value)} is at or above the ₹${settings.approvalThresholdInr} threshold)`
    : undefined;
};
