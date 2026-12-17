import type { CrmGateway } from './crm-gateway.type';
import { isBlank, type TransitionPolicy, type TransitionRule } from './transition-policy';

export const OPEN_OPPORTUNITY_STAGES = ['NEW', 'SCREENING', 'MEETING', 'PROPOSAL'] as const;

// Values and labels match the closeReason select on opportunity (fields/close-reason-on-opportunity.field.ts).
export const CLOSE_REASONS = [
  ['PRICE', 'Price'],
  ['QUALITY_OR_COA', 'Quality or COA'],
  ['LEAD_TIME', 'Lead time'],
  ['MINIMUM_ORDER_QUANTITY', 'Minimum order quantity'],
  ['COMPETITOR', 'Competitor'],
  ['BUYER_WENT_QUIET', 'Buyer went quiet'],
  ['OTHER', 'Other (see note)'],
] as const;

export type CloseReason = (typeof CLOSE_REASONS)[number][0];

// A deal is not won because the buyer went quiet or a competitor stepped in.
const WIN_REASONS: readonly CloseReason[] = ['PRICE', 'QUALITY_OR_COA', 'LEAD_TIME', 'MINIMUM_ORDER_QUANTITY', 'OTHER'];
const LOSS_REASONS: readonly CloseReason[] = CLOSE_REASONS.map(([value]) => value);

const labelsOf = (reasons: readonly CloseReason[]) =>
  reasons.map((reason) => CLOSE_REASONS.find(([value]) => value === reason)?.[1] ?? reason).join(', ');

export const amountMissing = (record: Record<string, unknown>): boolean => {
  const amount = record.amount as { amountMicros?: number | string | null; currencyCode?: string | null } | null | undefined;

  return (
    amount === null ||
    amount === undefined ||
    isBlank(amount.currencyCode) ||
    amount.amountMicros === null ||
    amount.amountMicros === undefined ||
    Number(amount.amountMicros) <= 0
  );
};

const closeReasonMissing = (record: Record<string, unknown>, allowed: readonly CloseReason[]): string[] => {
  if (!allowed.includes(record.closeReason as CloseReason)) return [`closeReason (one of: ${labelsOf(allowed)})`];
  return record.closeReason === 'OTHER' && isBlank(record.closeNote) ? ['closeNote (say why when the reason is Other)'] : [];
};

type Gate = (record: Record<string, unknown>, facts: Record<string, unknown>) => string[];
const companyRequired: Gate = (record) => (isBlank(record.companyId) ? ['company'] : []);

// Stage gates: what a deal must carry before it may enter a stage.
const STAGE_GATES: Record<(typeof OPEN_OPPORTUNITY_STAGES)[number], Gate> = {
  NEW: () => [],
  SCREENING: companyRequired,
  MEETING: companyRequired,
  PROPOSAL: (record, facts) => [
    ...companyRequired(record, facts),
    ...(amountMissing(record) ? ['amount'] : []),
    ...(Number(facts.quotationCount ?? 0) > 0 ? [] : ["a quotation on one of this deal's enquiries"]),
  ],
};

// Forecasting a deal as COMMIT is a promise to the manager, so it needs a value and a date.
export const forecastCategoryMissingFields = (record: Record<string, unknown>, category: string): string[] =>
  category === 'COMMIT' ? [...(amountMissing(record) ? ['amount'] : []), ...(isBlank(record.closeDate) ? ['closeDate'] : [])] : [];

const CLEARED_CLOSE = { closeReason: null, closeNote: null, closedAt: null };
const reasonRequired: TransitionRule['missingFields'] = (_record, input) => (input.reason?.trim() ? [] : ['reason']);

const countQuotations = async (gateway: CrmGateway, record: Record<string, unknown>) => {
  let quotationCount = 0;
  for (const enquiry of await gateway.listRecordsWhere('enquiry', { opportunityId: { eq: record.id } }, 50)) {
    quotationCount += (await gateway.listRecordsWhere('quotation', { enquiryId: { eq: enquiry.id } }, 50)).length;
  }
  return { quotationCount };
};

// Twenty's opportunity stages, plus LOST, which Twenty's stage select has no option for: a lost deal keeps
// its last stage and is marked by closeOutcome. CUSTOMER is won.
export const OPPORTUNITY_TRANSITION_POLICY: TransitionPolicy = {
  objectName: 'opportunity',
  stageField: 'stage',
  versionField: 'stageVersion',
  rulesVersion: 'opportunity-2026-12-17',
  readStage: (record) => (record.closeOutcome === 'LOST' ? 'LOST' : String(record.stage ?? '')),
  writeStage: (toStage) =>
    toStage === 'LOST' ? { closeOutcome: 'LOST' } : { stage: toStage, closeOutcome: toStage === 'CUSTOMER' ? 'WON' : null },
  loadFacts: countQuotations,
  rules: [
    ...OPEN_OPPORTUNITY_STAGES.map((to): TransitionRule => ({
      from: OPEN_OPPORTUNITY_STAGES.filter((stage) => stage !== to),
      to,
      missingFields: (record, _input, facts) => STAGE_GATES[to](record, facts),
    })),
    {
      from: OPEN_OPPORTUNITY_STAGES,
      to: 'CUSTOMER',
      missingFields: (record) => [...(amountMissing(record) ? ['amount'] : []), ...closeReasonMissing(record, WIN_REASONS)],
      patch: (_record, _input, now) => ({ closedAt: now.toISOString() }),
    },
    {
      from: OPEN_OPPORTUNITY_STAGES,
      to: 'LOST',
      missingFields: (record) => closeReasonMissing(record, LOSS_REASONS),
      patch: (_record, _input, now) => ({ closedAt: now.toISOString() }),
    },
    // Reopening a won or lost deal needs a reason and clears the close.
    { from: ['CUSTOMER'], to: 'PROPOSAL', missingFields: reasonRequired, patch: () => CLEARED_CLOSE },
    ...OPEN_OPPORTUNITY_STAGES.map((to): TransitionRule => ({ from: ['LOST'], to, missingFields: reasonRequired, patch: () => CLEARED_CLOSE })),
  ],
};
