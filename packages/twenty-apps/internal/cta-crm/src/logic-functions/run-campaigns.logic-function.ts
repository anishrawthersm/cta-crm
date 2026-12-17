import { defineLogicFunction } from 'twenty-sdk/define';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { readCampaignSettings, runDueCampaigns } from 'src/domain/email-campaigns';
import { GraphqlCrmGateway } from 'src/gateway/graphql-crm-gateway';

import { createCampaignEnginePorts } from './campaign-engine-ports';

const handler = async () => ({ ok: true, ...(await runDueCampaigns(new GraphqlCrmGateway(), createCampaignEnginePorts(), readCampaignSettings(process.env))) });

export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.runCampaigns,
  name: 'run-campaigns',
  description: 'Queues approved campaigns that are due, after checking the approval still matches the template, audience, sender and schedule',
  timeoutSeconds: 120,
  handler,
  cronTriggerSettings: { pattern: '*/15 * * * *' },
  httpRouteTriggerSettings: { path: '/campaigns/run', httpMethod: 'POST', isAuthRequired: true },
});
