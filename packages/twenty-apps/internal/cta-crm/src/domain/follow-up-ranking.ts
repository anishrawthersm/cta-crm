// INSTRUCTIONS.md §6: daily list of open quotations ranked by recency × value × tier.
// Rule-based (spec §8.1: computed rankings are deterministic; AI may only explain them).
export const FOLLOW_UP_RULES_VERSION = 'follow-up-2026-12-06';

const TIER_WEIGHT: Record<string, number> = { A: 1.5, B: 1, C: 0.6 };
const UNKNOWN_TIER_WEIGHT = 0.8;
const DAY_MS = 24 * 60 * 60 * 1000;

export type RankableQuotation = {
  id: string;
  name?: unknown;
  status?: unknown;
  sentAt?: unknown;
  validUntil?: unknown;
  quantityKg?: unknown;
  pricePerKg?: { amountMicros?: number | string | null; currencyCode?: string | null } | null;
  enquiry?: { buyer?: { name?: string | null; tier?: string | null } | null } | null;
};

export type FollowUp = { quotationId: string; score: number; reason: string; expired: boolean };

// Too early to chase in the first two days; most worth chasing up to two weeks; then fading.
export const recencyWeight = (daysSinceSent: number): number =>
  daysSinceSent < 2 ? 0.3 : daysSinceSent <= 14 ? 1 : Math.max(0.2, 1 - (daysSinceSent - 14) / 30);

// Log scale so one huge quote does not drown the list; FX rates to INR come from the operator.
export const valueWeight = (valueInr: number | undefined): number =>
  valueInr === undefined || valueInr <= 0 ? 1 : Math.max(0.5, Math.log10(valueInr) - 3);

const formatInr = (value: number) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(value);

export const rankFollowUps = (
  quotations: readonly RankableQuotation[],
  now: Date,
  fxRatesToInr: Readonly<Record<string, number>> = { INR: 1 },
): FollowUp[] =>
  quotations
    .filter((quotation) => quotation.status === 'SENT' && typeof quotation.sentAt === 'string')
    .map((quotation) => {
      const days = Math.max(0, Math.floor((now.getTime() - new Date(String(quotation.sentAt)).getTime()) / DAY_MS));
      const currency = quotation.pricePerKg?.currencyCode ?? undefined;
      const rate = currency === undefined ? undefined : fxRatesToInr[currency];
      const amount = Number(quotation.pricePerKg?.amountMicros ?? 0) / 1_000_000;
      const quantity = Number(quotation.quantityKg ?? 0);
      const valueInr = rate === undefined || amount <= 0 || quantity <= 0 ? undefined : amount * quantity * rate;
      const tier = quotation.enquiry?.buyer?.tier ?? undefined;
      const tierWeight = tier === undefined ? UNKNOWN_TIER_WEIGHT : (TIER_WEIGHT[tier] ?? UNKNOWN_TIER_WEIGHT);
      const expired = typeof quotation.validUntil === 'string' && new Date(`${quotation.validUntil}T23:59:59Z`).getTime() < now.getTime();
      const score = Math.round(recencyWeight(days) * valueWeight(valueInr) * tierWeight * (expired ? 1.2 : 1) * 100) / 100;
      const valueText =
        valueInr !== undefined ? `≈ ₹${formatInr(valueInr)}` : rate === undefined && currency !== undefined ? `no ${currency} rate` : 'value unknown';

      return {
        quotationId: quotation.id,
        score,
        expired,
        reason: [`sent ${days} d ago`, valueText, `tier ${tier ?? 'unset'}`, ...(expired ? ['validity passed: win, lose or revise'] : [])].join(', '),
      };
    })
    .sort((left, right) => right.score - left.score);
