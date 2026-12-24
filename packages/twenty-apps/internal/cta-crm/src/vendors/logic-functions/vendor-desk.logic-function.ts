import { defineLogicFunction } from 'twenty-sdk/define';
import type { LogicFunctionExecutionContext } from 'twenty-sdk/logic-function';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { GraphqlCrmGateway } from 'src/gateway/graphql-crm-gateway';
import { readCommandInput } from 'src/logic-functions/read-command-input';
import { resolveActor } from 'src/logic-functions/resolve-actor';
import { answerDeskRequest, type DeskRequest } from 'src/vendors/desk/answer-desk-request';

import { buildActionContext } from './build-action-context';

const handler = async (payload: unknown, context: LogicFunctionExecutionContext) =>
  answerDeskRequest(readCommandInput<DeskRequest>(payload), await buildActionContext(new GraphqlCrmGateway(), resolveActor(context)));

export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.vendorDesk,
  name: 'vendor-desk',
  description: 'Reads what the vendor screens show: open work, one record with its next steps, choices for a form, who can supply a product, and reports. It changes nothing',
  timeoutSeconds: 60,
  handler,
  httpRouteTriggerSettings: { path: '/vendors/desk', httpMethod: 'POST', isAuthRequired: true },
});
