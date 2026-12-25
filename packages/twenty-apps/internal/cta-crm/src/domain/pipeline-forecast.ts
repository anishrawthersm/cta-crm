import { fail, type CommandResult } from './command-result';
import type { CrmGateway, CrmRecord } from './crm-gateway.type';
import { CLOSE_REASONS, forecastCategoryMissingFields, OPPORTUNITY_TRANSITION_POLICY } from './opportunity-transitions';

// Spec R-2.2-6 (forecast category, quota) and R-10-1 (win rate and weighted pipeline, with their formulas).

export const FORECAST_CATEGORIES = ['PIPELINE', 'BEST_CASE', 'COMMIT', 'CLOSED', 'OMITTED'] as const;
export type ForecastCategory = (typeof FORECAST_CATEGORIES)[number];

// CLOSED only comes from winning; an owner may override an open deal to any other category.
const OVERRIDABLE: readonly ForecastCategory[] = ['PIPELINE', 'BEST_CASE', 'COMMIT', 'OMITTED'];

// Chance that an open deal in each stage closes won; used for the weighted pipeline.
export const STAGE_PROBABILITY: Readonly<Record<string, number>> = { NEW: 0.1, SCREENING: 0.2, MEETING: 0.4, PROPOSAL: 0.6 };

const DAY_MS = 24 * 60 * 60 * 1000;
const IST_OFFSET_MS = 330 * 60 * 1000;

export const dealStage = (deal: Record<string, unknown>) => OPPORTUNITY_TRANSITION_POLICY.readStage?.(deal) ?? String(deal.stage);
export const isWon = (deal: Record<string, unknown>) => dealStage(deal) === 'CUSTOMER';
export const isLost = (deal: Record<string, unknown>) => dealStage(deal) === 'LOST';
export const isOpen = (deal: Record<string, unknown>) => !isWon(deal) && !isLost(deal);

export const derivedForecastCategory = (deal: Record<string, unknown>): ForecastCategory => {
  if (isWon(deal)) return 'CLOSED';
  if (isLost(deal)) return 'OMITTED';
  return dealStage(deal) === 'PROPOSAL' ? 'BEST_CASE' : 'PIPELINE';
};

export const forecastCategoryOf = (deal: Record<string, unknown>): ForecastCategory =>
  isOpen(deal) && OVERRIDABLE.includes(deal.forecastCategory as ForecastCategory) ? (deal.forecastCategory as ForecastCategory) : derivedForecastCategory(deal);

export type SetForecastInput = { recordId: string; category: string | null; actor: string };

export const setForecastCategory = async (
  gateway: CrmGateway,
  input: SetForecastInput,
  now: Date = new Date(),
): Promise<CommandResult<{ recordId: string; category: ForecastCategory; overridden: boolean }>> => {
  const deal = await gateway.findRecord('opportunity', input.recordId);
  if (deal === undefined) return fail('NOT_FOUND', `opportunity ${input.recordId} not found`);
  if (!isOpen(deal)) return fail('TRANSITION_NOT_ALLOWED', 'A won or lost deal takes its forecast category from the close; reopen it first');

  if (input.category === null) {
    await gateway.updateRecord('opportunity', deal.id, { forecastCategory: null, forecastSetBy: input.actor, forecastSetAt: now.toISOString() });
    return { ok: true, recordId: deal.id, category: derivedForecastCategory(deal), overridden: false };
  }

  if (!OVERRIDABLE.includes(input.category as ForecastCategory)) {
    return fail('VALIDATION_FAILED', `Forecast category must be one of ${OVERRIDABLE.join(', ')}; CLOSED comes from winning the deal`);
  }

  const missingFields = forecastCategoryMissingFields(deal, input.category);
  if (missingFields.length > 0) {
    return fail('MISSING_REQUIRED_FIELDS', `Fill ${missingFields.join(', ')} before forecasting this deal as ${input.category}`, { missingFields });
  }

  await gateway.updateRecord('opportunity', deal.id, { forecastCategory: input.category, forecastSetBy: input.actor, forecastSetAt: now.toISOString() });
  return { ok: true, recordId: deal.id, category: input.category as ForecastCategory, overridden: true };
};

// Monthly quotas in INR, from CTA_SALES_QUOTAS_INR: {"default": {"Gagana": 500000}, "2027-01": {"Gagana": 600000}}.
export type SalesQuotas = Readonly<Record<string, Readonly<Record<string, number>>>>;

export const parseSalesQuotas = (raw: string | undefined): { quotas: SalesQuotas; errors: string[] } => {
  if (raw === undefined || raw.trim() === '') return { quotas: {}, errors: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { quotas: {}, errors: ['CTA_SALES_QUOTAS_INR is not valid JSON'] };
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return { quotas: {}, errors: ['CTA_SALES_QUOTAS_INR must be an object of months'] };

  const quotas: Record<string, Record<string, number>> = {};
  const errors: string[] = [];
  for (const [month, owners] of Object.entries(parsed)) {
    if (month !== 'default' && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
      errors.push(`${month} is not "default" or a month like 2027-01`);
      continue;
    }
    for (const [owner, amount] of Object.entries((owners ?? {}) as Record<string, unknown>)) {
      if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0) errors.push(`${month}.${owner} must be an amount in INR`);
      else quotas[month] = { ...quotas[month], [owner.trim()]: amount };
    }
  }
  return { quotas, errors };
};

export const quotaFor = (quotas: SalesQuotas, owner: string, month: string): number | undefined => quotas[month]?.[owner] ?? quotas.default?.[owner];

// Month in India time; a bare date (YYYY-MM-DD) is already local.
export const istMonth = (value: unknown): string | undefined => {
  if (typeof value !== 'string' || value.trim() === '') return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value.slice(0, 7);
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? undefined : new Date(time + IST_OFFSET_MS).toISOString().slice(0, 7);
};

export const dealValueInr = (deal: Record<string, unknown>, fxRatesToInr: Readonly<Record<string, number>>): number | undefined => {
  const amount = deal.amount as { amountMicros?: number | string | null; currencyCode?: string | null } | null | undefined;
  const micros = Number(amount?.amountMicros ?? 0);
  const rate = amount?.currencyCode === 'INR' ? 1 : amount?.currencyCode ? fxRatesToInr[amount.currencyCode] : undefined;
  return rate === undefined || !(micros > 0) ? undefined : (micros / 1_000_000) * rate;
};

// When the deal closed: the moment the close was recorded, else the close date the owner entered.
export const closedOn = (deal: Record<string, unknown>): unknown => deal.closedAt ?? deal.closeDate;
const ownerOf = (deal: Record<string, unknown>) => (typeof deal.salesOwner === 'string' && deal.salesOwner.trim() !== '' ? deal.salesOwner.trim() : 'Unassigned');

type Tally = { count: number; valueInr: number };
const add = (tally: Tally | undefined, value: number | undefined): Tally => ({ count: (tally?.count ?? 0) + 1, valueInr: (tally?.valueInr ?? 0) + (value ?? 0) });

export type PipelineFigures = {
  winRate: { won: number; lost: number; wonValueInr: number; lostValueInr: number; byCount: number | null; byValue: number | null; unvalued: number; lostReasons: Record<string, number> };
  pipeline: { open: number; valueInr: number; weightedInr: number; unvalued: number; byStage: Record<string, Tally & { weightedInr: number }> };
  forecast: { month: string; byCategory: Record<ForecastCategory, Tally>; undated: number; unvalued: number };
  attainment: { month: string; owners: Record<string, { quotaInr: number | null; wonInr: number; attainment: number | null }>; undatedWins: number; unvaluedWins: number };
};

export type PipelineInput = { now: Date; opportunities: CrmRecord[]; fxRatesToInr: Readonly<Record<string, number>>; quotas: SalesQuotas };

export const buildPipelineFigures = ({ now, opportunities, fxRatesToInr, quotas }: PipelineInput): PipelineFigures => {
  const end = now.getTime();
  const start = end - 7 * DAY_MS;
  const month = istMonth(now.toISOString()) as string;
  const value = (deal: CrmRecord) => dealValueInr(deal, fxRatesToInr);
  const closedThisWeek = (deal: CrmRecord) => {
    const raw = closedOn(deal);
    const time = typeof raw === 'string' ? new Date(raw).getTime() : Number.NaN;
    return time >= start && time < end;
  };

  const won = opportunities.filter((deal) => isWon(deal) && closedThisWeek(deal));
  const lost = opportunities.filter((deal) => isLost(deal) && closedThisWeek(deal));
  const valuedWon = won.map(value).filter((entry): entry is number => entry !== undefined);
  const valuedLost = lost.map(value).filter((entry): entry is number => entry !== undefined);
  const wonValueInr = valuedWon.reduce((sum, entry) => sum + entry, 0);
  const lostValueInr = valuedLost.reduce((sum, entry) => sum + entry, 0);
  const lostReasons: Record<string, number> = {};
  for (const deal of lost) {
    const reason = CLOSE_REASONS.find(([reasonValue]) => reasonValue === deal.closeReason)?.[1] ?? 'No reason given';
    lostReasons[reason] = (lostReasons[reason] ?? 0) + 1;
  }

  const open = opportunities.filter(isOpen);
  const byStage: PipelineFigures['pipeline']['byStage'] = {};
  const byCategory = Object.fromEntries(FORECAST_CATEGORIES.map((category) => [category, { count: 0, valueInr: 0 }])) as Record<ForecastCategory, Tally>;
  let pipelineUnvalued = 0;
  let undated = 0;
  let forecastUnvalued = 0;

  for (const deal of open) {
    const stage = dealStage(deal);
    const dealValue = value(deal);
    if (dealValue === undefined) pipelineUnvalued += 1;
    const tally = add(byStage[stage], dealValue);
    byStage[stage] = { ...tally, weightedInr: (byStage[stage]?.weightedInr ?? 0) + (dealValue ?? 0) * (STAGE_PROBABILITY[stage] ?? 0) };

    // The month's forecast holds open deals expected to close by month end, overdue ones included.
    const closeMonth = istMonth(deal.closeDate);
    if (closeMonth === undefined) undated += 1;
    else if (closeMonth <= month) {
      if (dealValue === undefined) forecastUnvalued += 1;
      const category = forecastCategoryOf(deal);
      byCategory[category] = add(byCategory[category], dealValue);
    }
  }

  const owners: PipelineFigures['attainment']['owners'] = {};
  for (const owner of new Set([...Object.keys(quotas.default ?? {}), ...Object.keys(quotas[month] ?? {})])) {
    owners[owner] = { quotaInr: quotaFor(quotas, owner, month) ?? null, wonInr: 0, attainment: null };
  }
  let undatedWins = 0;
  let unvaluedWins = 0;
  for (const deal of opportunities.filter(isWon)) {
    const wonMonth = istMonth(closedOn(deal));
    if (wonMonth === undefined) {
      undatedWins += 1;
      continue;
    }
    if (wonMonth !== month) continue;
    const dealValue = value(deal);
    if (dealValue === undefined) unvaluedWins += 1;
    byCategory.CLOSED = add(byCategory.CLOSED, dealValue);
    const owner = ownerOf(deal);
    owners[owner] = { quotaInr: owners[owner]?.quotaInr ?? quotaFor(quotas, owner, month) ?? null, wonInr: (owners[owner]?.wonInr ?? 0) + (dealValue ?? 0), attainment: null };
  }
  for (const entry of Object.values(owners)) entry.attainment = entry.quotaInr === null || entry.quotaInr <= 0 ? null : entry.wonInr / entry.quotaInr;

  return {
    winRate: {
      won: won.length,
      lost: lost.length,
      wonValueInr,
      lostValueInr,
      byCount: won.length + lost.length === 0 ? null : won.length / (won.length + lost.length),
      byValue: wonValueInr + lostValueInr === 0 ? null : wonValueInr / (wonValueInr + lostValueInr),
      unvalued: won.length + lost.length - valuedWon.length - valuedLost.length,
      lostReasons,
    },
    pipeline: {
      open: open.length,
      valueInr: Object.values(byStage).reduce((sum, entry) => sum + entry.valueInr, 0),
      weightedInr: Object.values(byStage).reduce((sum, entry) => sum + entry.weightedInr, 0),
      unvalued: pipelineUnvalued,
      byStage,
    },
    forecast: { month, byCategory, undated, unvalued: forecastUnvalued },
    attainment: { month, owners, undatedWins, unvaluedWins },
  };
};
