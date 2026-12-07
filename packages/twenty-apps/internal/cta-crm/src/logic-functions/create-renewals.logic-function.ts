import { defineLogicFunction } from 'twenty-sdk/define';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { createRenewalOpportunities, DEFAULT_REORDER_CYCLE_DAYS } from 'src/domain/order-export.commands';
import { GraphqlCrmGateway } from 'src/gateway/graphql-crm-gateway';

const handler = async () => {
  const cycle = Number(process.env.CTA_REORDER_CYCLE_DAYS);
  return { ok: true, ...(await createRenewalOpportunities(new GraphqlCrmGateway(), { cycleDays: Number.isFinite(cycle) && cycle > 0 ? cycle : DEFAULT_REORDER_CYCLE_DAYS })) };
};

export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.createRenewals,
  name: 'create-renewals',
  description: 'Creates one renewal opportunity per accepted order before its reorder cycle ends',
  timeoutSeconds: 60,
  handler,
  // 07:30 IST daily.
  cronTriggerSettings: { pattern: '0 2 * * *' },
  httpRouteTriggerSettings: { path: '/orders/renewals', httpMethod: 'POST', isAuthRequired: true },
});
