import { defineLogicFunction } from 'twenty-sdk/define';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { GraphqlCrmGateway } from 'src/gateway/graphql-crm-gateway';
import { runDailyCheck } from 'src/vendors/desk/run-daily-check';

const handler = async () => {
  const { alerts, ...repairs } = await runDailyCheck(new GraphqlCrmGateway(), new Date());
  return { ok: true, ...repairs, late: alerts.late.length, dueSoon: alerts.soon.length, waiting: alerts.waiting };
};

export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.vendorDailyCheck,
  name: 'vendor-daily-check',
  description: 'Finishes vendor steps that were cut short (history rows, bank detail holds, goods and bill matching) and counts what is late. It decides nothing and sends nothing',
  timeoutSeconds: 300,
  handler,
  // 07:45 IST, before the daily digest.
  cronTriggerSettings: { pattern: '15 2 * * *' },
  httpRouteTriggerSettings: { path: '/vendors/daily-check', httpMethod: 'POST', isAuthRequired: true },
});
