import { defineLogicFunction } from 'twenty-sdk/define';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { FOLLOW_UP_RULES_VERSION, rankFollowUps, type RankableQuotation } from 'src/domain/follow-up-ranking';
import { GraphqlCrmGateway } from 'src/gateway/graphql-crm-gateway';

import { readQuotePolicySettings } from './read-app-settings';
import { readCommandInput } from './read-command-input';

type RankInput = { fxRatesToInr?: Record<string, number>; limit?: number };

// Writes each score onto its quotation, so a view sorted by score is the daily follow-up list.
const handler = async (payload: unknown) => {
  const input = readCommandInput<RankInput | undefined>(payload) ?? {};
  const gateway = new GraphqlCrmGateway();
  const now = new Date();
  const open = (await gateway.listRecordsWhere('quotation', { status: { eq: 'SENT' } }, 500)) as unknown as RankableQuotation[];
  const ranked = rankFollowUps(open, now, { ...readQuotePolicySettings().fxRatesToInr, ...(input.fxRatesToInr ?? {}) });

  for (const followUp of ranked) {
    await gateway.updateRecord('quotation', followUp.quotationId, {
      followUpScore: followUp.score,
      followUpReason: followUp.reason,
      followUpRankedAt: now.toISOString(),
    });
  }

  return { ok: true, rulesVersion: FOLLOW_UP_RULES_VERSION, ranked: ranked.slice(0, input.limit ?? 20) };
};

export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.rankFollowUps,
  name: 'rank-follow-ups',
  description: 'Ranks sent quotations for follow-up by recency, value and buyer tier',
  timeoutSeconds: 60,
  handler,
  // 08:00 IST every day.
  cronTriggerSettings: { pattern: '30 2 * * *' },
  httpRouteTriggerSettings: { path: '/quotations/follow-ups', httpMethod: 'POST', isAuthRequired: true },
});
