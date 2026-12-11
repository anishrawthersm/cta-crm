import { defineLogicFunction } from 'twenty-sdk/define';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { recordErpDecision } from 'src/domain/order-export.commands';
import { GraphqlCrmGateway } from 'src/gateway/graphql-crm-gateway';

import { readCommandInput } from './read-command-input';

const handler = (payload: unknown) =>
  recordErpDecision(new GraphqlCrmGateway(), readCommandInput<{ requestKey: string; decision: 'ACCEPTED' | 'REJECTED'; erpReference?: string; note?: string }>(payload));

export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.recordErpDecision,
  name: 'record-erp-decision',
  description: 'Records the ERP or accounts answer (accepted or rejected) on an order request',
  timeoutSeconds: 15,
  handler,
  httpRouteTriggerSettings: { path: '/orders/decision', httpMethod: 'POST', isAuthRequired: true },
});
