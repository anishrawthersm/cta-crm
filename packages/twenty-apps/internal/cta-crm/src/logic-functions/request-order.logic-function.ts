import { defineLogicFunction } from 'twenty-sdk/define';
import type { LogicFunctionExecutionContext } from 'twenty-sdk/logic-function';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { requestOrder } from 'src/domain/request-order.command';
import { GraphqlCrmGateway } from 'src/gateway/graphql-crm-gateway';

import { readCommandInput } from './read-command-input';
import { resolveActor } from './resolve-actor';

// Also called automatically when a quotation is won; this route is for retries and backfill.
const handler = (payload: unknown, context: LogicFunctionExecutionContext) =>
  requestOrder(new GraphqlCrmGateway(), { quotationId: readCommandInput<{ quotationId: string }>(payload).quotationId, actor: resolveActor(context) });

export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.requestOrder,
  name: 'request-order',
  description: 'Creates one order request per won quotation revision from its frozen terms',
  timeoutSeconds: 30,
  handler,
  httpRouteTriggerSettings: { path: '/orders/request', httpMethod: 'POST', isAuthRequired: true },
});
