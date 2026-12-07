import { defineLogicFunction } from 'twenty-sdk/define';
import type { LogicFunctionExecutionContext } from 'twenty-sdk/logic-function';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { QUOTATION_TRANSITION_POLICY } from 'src/domain/quotation-transitions';
import { requestOrder } from 'src/domain/request-order.command';
import { transitionRecord, type TransitionRecordInput } from 'src/domain/transition-record.command';
import { GraphqlCrmGateway } from 'src/gateway/graphql-crm-gateway';

import { readQuotePolicySettings } from './read-app-settings';
import { readCommandInput } from './read-command-input';
import { resolveActor } from './resolve-actor';

const handler = async (payload: unknown, context: LogicFunctionExecutionContext) => {
  const gateway = new GraphqlCrmGateway();
  const actor = resolveActor(context);
  const result = await transitionRecord(gateway, QUOTATION_TRANSITION_POLICY, {
    ...readCommandInput<Omit<TransitionRecordInput, 'actor' | 'settings'>>(payload),
    actor,
    // Settings always come from the workspace, never from the caller.
    settings: readQuotePolicySettings(),
  });

  // A won quotation hands off to the ERP queue straight away; requestOrder is idempotent.
  if (result.ok && result.toStage === 'WON') {
    return { ...result, orderRequest: await requestOrder(gateway, { quotationId: result.recordId, actor }) };
  }

  return result;
};

export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.transitionQuotation,
  name: 'transition-quotation',
  description: 'Sends, wins, loses, expires or revises a quotation with required-field and version checks',
  timeoutSeconds: 15,
  handler,
  httpRouteTriggerSettings: { path: '/quotations/transition', httpMethod: 'POST', isAuthRequired: true },
});
