import { defineLogicFunction } from 'twenty-sdk/define';
import type { LogicFunctionExecutionContext } from 'twenty-sdk/logic-function';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { GraphqlCrmGateway } from 'src/gateway/graphql-crm-gateway';
import { readCommandInput } from 'src/logic-functions/read-command-input';
import { resolveActor } from 'src/logic-functions/resolve-actor';
import { executeVendorAction } from 'src/vendors/actions';
import type { VendorActionRequest } from 'src/vendors/actions/vendor-action.types';

import { buildActionContext } from './build-action-context';

const handler = async (payload: unknown, context: LogicFunctionExecutionContext) =>
  executeVendorAction(readCommandInput<VendorActionRequest>(payload), await buildActionContext(new GraphqlCrmGateway(), resolveActor(context)));

export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.vendorAction,
  name: 'vendor-action',
  description: 'Carries out one step on a vendor record (approve, record a quote, receive a lot, match a bill …) after checking who asks, the record version and the rules',
  timeoutSeconds: 60,
  handler,
  httpRouteTriggerSettings: { path: '/vendors/action', httpMethod: 'POST', isAuthRequired: true },
});
