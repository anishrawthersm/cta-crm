import { DEFAULT_QUOTE_POLICY_SETTINGS, type QuotePolicySettings } from 'src/domain/quote-approval-threshold';

// Application variables (application.config.ts) reach logic functions as environment variables.
export const readQuotePolicySettings = (environment: Record<string, string | undefined> = process.env): QuotePolicySettings => {
  const threshold = Number(environment.CTA_QUOTE_APPROVAL_THRESHOLD_INR);
  let rates: Record<string, number> = {};

  try {
    const parsed = JSON.parse(environment.CTA_FX_RATES_TO_INR ?? '{}') as unknown;
    if (parsed !== null && typeof parsed === 'object') {
      rates = Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, number] => typeof entry[1] === 'number' && entry[1] > 0));
    }
  } catch {
    rates = {};
  }

  return {
    approvalThresholdInr: Number.isFinite(threshold) && threshold > 0 ? threshold : DEFAULT_QUOTE_POLICY_SETTINGS.approvalThresholdInr,
    fxRatesToInr: { ...rates, INR: 1 },
  };
};
