import { defineLogicFunction } from 'twenty-sdk/define';
import type { LogicFunctionExecutionContext } from 'twenty-sdk/logic-function';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { setParentCompany, type SetParentInput } from 'src/domain/account-hierarchy';
import { GraphqlCrmGateway } from 'src/gateway/graphql-crm-gateway';

import { readCommandInput } from './read-command-input';
import { resolveActor } from './resolve-actor';

// parentCompanyId null takes the company out of its group.
const handler = (payload: unknown, context: LogicFunctionExecutionContext) => {
  const input = readCommandInput<Omit<SetParentInput, 'actor'>>(payload);

  return setParentCompany(new GraphqlCrmGateway(), { companyId: input.companyId, parentCompanyId: input.parentCompanyId ?? null, actor: resolveActor(context) });
};

export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.setParentCompany,
  name: 'set-parent-company',
  description: 'Puts a company under a parent company (group buyer), refusing loops and groups deeper than four levels',
  timeoutSeconds: 30,
  handler,
  httpRouteTriggerSettings: { path: '/companies/parent', httpMethod: 'POST', isAuthRequired: true },
});
