import { isBlank, type TransitionPolicy } from './transition-policy';

const OPEN_STAGES = ['NEW', 'SCREENING', 'MEETING', 'PROPOSAL'] as const;

const amountMissing = (record: Record<string, unknown>): string[] => {
  const amount = record.amount as { amountMicros?: number | string | null; currencyCode?: string | null } | null;

  return amount === null ||
    amount === undefined ||
    isBlank(amount.currencyCode) ||
    amount.amountMicros === null ||
    amount.amountMicros === undefined ||
    Number(amount.amountMicros) <= 0
    ? ['amount']
    : [];
};

// Twenty's default opportunity stages. Open stages move freely; winning (CUSTOMER) needs an amount.
export const OPPORTUNITY_TRANSITION_POLICY: TransitionPolicy = {
  objectName: 'opportunity',
  stageField: 'stage',
  versionField: 'stageVersion',
  rulesVersion: 'opportunity-2026-12-06',
  rules: [
    ...OPEN_STAGES.map((to) => ({ from: OPEN_STAGES.filter((stage) => stage !== to), to })),
    { from: OPEN_STAGES, to: 'CUSTOMER', missingFields: (record) => amountMissing(record) },
    { from: ['CUSTOMER'], to: 'PROPOSAL', missingFields: (_record, input) => (input.reason?.trim() ? [] : ['reason']) },
  ],
};
