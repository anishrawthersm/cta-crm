import { defineLogicFunction } from 'twenty-sdk/define';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { buildGroupRollup } from 'src/domain/account-hierarchy';
import { fail } from 'src/domain/command-result';
import { GraphqlCrmGateway } from 'src/gateway/graphql-crm-gateway';
import { readQuotePolicySettings } from 'src/logic-functions/read-app-settings';

import { readCommandInput } from './read-command-input';

const handler = async (payload: unknown) => {
  const { companyId } = readCommandInput<{ companyId: string }>(payload);
  const gateway = new GraphqlCrmGateway();
  const rollup = buildGroupRollup({
    now: new Date(),
    companyId,
    companies: await gateway.listRecords('company', 2000),
    opportunities: await gateway.listRecords('opportunity', 2000),
    enquiries: await gateway.listRecords('enquiry', 2000),
    fxRatesToInr: readQuotePolicySettings().fxRatesToInr,
  });

  return rollup === undefined ? fail('NOT_FOUND', `company ${companyId} not found`) : { ok: true, ...rollup };
};

export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.groupRollup,
  name: 'group-rollup',
  description: 'Rolls up open pipeline, won value in the last 12 months and open enquiries for a company and everything under it',
  timeoutSeconds: 60,
  handler,
  httpRouteTriggerSettings: { path: '/companies/group-rollup', httpMethod: 'POST', isAuthRequired: true },
});
