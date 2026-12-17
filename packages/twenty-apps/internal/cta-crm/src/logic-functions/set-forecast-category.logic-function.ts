import { defineLogicFunction } from 'twenty-sdk/define';
import type { LogicFunctionExecutionContext } from 'twenty-sdk/logic-function';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { setForecastCategory, type SetForecastInput } from 'src/domain/pipeline-forecast';
import { GraphqlCrmGateway } from 'src/gateway/graphql-crm-gateway';

import { readCommandInput } from './read-command-input';
import { resolveActor } from './resolve-actor';

// category null clears the override, so the deal follows its stage again.
const handler = (payload: unknown, context: LogicFunctionExecutionContext) => {
  const input = readCommandInput<Omit<SetForecastInput, 'actor'>>(payload);

  return setForecastCategory(new GraphqlCrmGateway(), { recordId: input.recordId, category: input.category ?? null, actor: resolveActor(context) });
};

export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.setForecastCategory,
  name: 'set-forecast-category',
  description: "Sets or clears an owner's forecast category on an open deal, recording who and when",
  timeoutSeconds: 15,
  handler,
  httpRouteTriggerSettings: { path: '/opportunities/forecast', httpMethod: 'POST', isAuthRequired: true },
});
