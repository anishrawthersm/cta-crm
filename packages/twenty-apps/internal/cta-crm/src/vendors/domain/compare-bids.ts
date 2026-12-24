import type { CrmRecord } from 'src/domain/crm-gateway.type';

import { landedCost, type ExchangeRates, type LandedCost } from './landed-cost';
import { numberOf, round, textOf } from './record-values';

export const WEIGHT_NAMES = ['cost', 'quality', 'delivery', 'payment'] as const;
export type WeightName = (typeof WEIGHT_NAMES)[number];
export type Weights = Record<WeightName, number>;
export const DEFAULT_WEIGHTS: Weights = { cost: 60, quality: 25, delivery: 10, payment: 5 };

export const weightProblem = (weights: Partial<Weights>): string | undefined => {
  const numbers = WEIGHT_NAMES.map((name) => weights[name]);
  if (numbers.some((value) => typeof value !== 'number' || value < 0 || value > 100)) return 'Each weight must be between 0 and 100';
  return round((numbers as number[]).reduce((sum, value) => sum + value, 0), 4) === 100 ? undefined : 'The weights must add up to 100';
};

// Undefined as soon as one weighted score is missing: a partial total would look like a full one.
export const weightedTotal = (weights: Weights, scores: Partial<Record<WeightName, number | null>>): number | undefined => {
  if (weightProblem(weights) !== undefined) return undefined;
  const used = WEIGHT_NAMES.filter((name) => weights[name] > 0);
  if (used.some((name) => typeof scores[name] !== 'number')) return undefined;
  return round(used.reduce((sum, name) => sum + (weights[name] * (scores[name] as number)) / 100, 0), 1);
};

export type Invitation = {
  vendorId: string;
  vendorName: string;
  status: 'ASKED' | 'QUOTED' | 'DECLINED';
  sentVia: string | null;
  sentOn: string | null;
  revision: number;
  qualityScore: number | null;
  qualityReason: string | null;
  scoredBy: string | null;
  note: string | null;
};

export type ComparedBid = {
  quoteId: string;
  vendorId: string;
  vendorName: string;
  price: string;
  cost: LandedCost | null;
  leadTimeDays: number | null;
  paymentDays: number | null;
  moqKg: number | null;
  scores: Record<WeightName, number | null>;
  total: number | null;
  rank: number | null;
  problems: string[];
};

export type Comparison = { round: number; quantityKg: number; weights: Weights; comparedAt: string; ratesAsOf: string | null; bids: ComparedBid[]; recommendation: string };

const MAX_PAYMENT_DAYS = 90;

export const compareBids = (input: { quotes: readonly CrmRecord[]; vendors: readonly CrmRecord[]; invitations: readonly Invitation[]; quantityKg: number; weights: Weights; round: number; rates: ExchangeRates; now: Date }): Comparison => {
  const { quotes, vendors, invitations, quantityKg, weights, rates } = input;
  const rows = quotes.map((quote): ComparedBid => {
    const vendor = vendors.find((candidate) => candidate.id === quote.vendorId);
    const invitation = invitations.find((candidate) => candidate.vendorId === quote.vendorId);
    const result = landedCost(quote, quantityKg, rates);
    const money = quote.pricePerKg as { amountMicros?: number | string; currencyCode?: string } | null;
    const vendorScore = vendor?.scoreBand !== 'NOT_ENOUGH_DATA' ? numberOf(vendor?.score) : undefined;
    const moqKg = numberOf(quote.moqKg) ?? null;
    return {
      quoteId: quote.id,
      vendorId: String(quote.vendorId),
      vendorName: textOf(vendor?.name) ?? invitation?.vendorName ?? 'Vendor',
      price: `${money?.currencyCode ?? ''} ${round(Number(money?.amountMicros ?? 0) / 1_000_000)}`.trim(),
      cost: result.ok ? result.cost : null,
      leadTimeDays: numberOf(quote.leadTimeDays) ?? null,
      paymentDays: numberOf(quote.paymentDays) ?? null,
      moqKg,
      scores: { cost: null, quality: invitation?.qualityScore ?? vendorScore ?? null, delivery: null, payment: numberOf(quote.paymentDays) === undefined ? null : round((Math.min(numberOf(quote.paymentDays) as number, MAX_PAYMENT_DAYS) / MAX_PAYMENT_DAYS) * 100, 1) },
      total: null,
      rank: null,
      problems: [...(result.ok ? [] : [result.problem]), ...(moqKg !== null && moqKg > quantityKg ? [`The minimum order is ${moqKg} kg`] : [])],
    };
  });

  const costs = rows.flatMap((row) => row.cost?.perKgInr ?? []);
  const leadTimes = rows.flatMap((row) => (row.leadTimeDays === null ? [] : Math.max(1, row.leadTimeDays)));
  for (const row of rows) {
    row.scores.cost = row.cost === null ? null : round((Math.min(...costs) / row.cost.perKgInr) * 100, 1);
    row.scores.delivery = row.leadTimeDays === null ? null : round((Math.min(...leadTimes) / Math.max(1, row.leadTimeDays)) * 100, 1);
    row.total = weightedTotal(weights, row.scores) ?? null;
    if (row.total === null) row.problems.push(`No total: ${WEIGHT_NAMES.filter((name) => weights[name] > 0 && row.scores[name] === null).join(', ')} not scored`);
  }

  const ranked = rows.filter((row) => row.total !== null).sort((left, right) => (right.total as number) - (left.total as number) || (left.cost?.perKgInr ?? 0) - (right.cost?.perKgInr ?? 0));
  ranked.forEach((row, index) => (row.rank = index + 1));
  const unranked = rows.filter((row) => row.total === null);

  return {
    round: input.round,
    quantityKg,
    weights,
    comparedAt: input.now.toISOString(),
    ratesAsOf: rates.fxRatesAsOf ?? null,
    bids: [...ranked, ...unranked],
    // Naming a winner while a quote is unscored would hide that it was never compared.
    recommendation: rows.length === 0 ? 'No quotes to compare' : unranked.length > 0 ? `No recommendation yet: ${unranked.map((row) => row.vendorName).join(', ')} still ${unranked.length === 1 ? 'has' : 'have'} gaps` : `${ranked[0]?.vendorName} has the best total`,
  };
};

export const priceRequestText = (request: CrmRecord, productName: string, buyingEntity: string, closesOn: string | undefined) =>
  [
    'Hello,',
    '',
    `${buyingEntity} is looking for a quote for ${productName}${textOf(request.grade) === undefined ? '' : `, ${String(request.grade)}`}. The quantity is ${String(request.quantityKg)} kg, delivered to ${textOf(request.deliverySite) ?? 'our site'}${textOf(request.neededBy) === undefined ? '' : ` by ${String(request.neededBy).slice(0, 10)}`}.`,
    '',
    `Please give your price per kg before GST, freight, minimum order, lead time and payment terms, and say how long the quote is valid. We also need a sample and your certificate of analysis format.${closesOn === undefined ? '' : ` Your reply is due by ${closesOn}.`}`,
    '',
    'Thank you',
  ].join('\n');
