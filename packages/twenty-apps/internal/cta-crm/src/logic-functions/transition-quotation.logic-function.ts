import { defineLogicFunction } from 'twenty-sdk/define';
import type { LogicFunctionExecutionContext } from 'twenty-sdk/logic-function';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { QUOTATION_TRANSITION_POLICY } from 'src/domain/quotation-transitions';
import { transitionRecord, type TransitionRecordInput } from 'src/domain/transition-record.command';
import { GraphqlCrmGateway } from 'src/gateway/graphql-crm-gateway';

import { readQuotePolicySettings } from './read-app-settings';
import { readCommandInput } from './read-command-input';
import { resolveActor } from './resolve-actor';

const handler = (payload: unknown, context: LogicFunctionExecutionContext) =>
  transitionRecord(new GraphqlCrmGateway(), QUOTATION_TRANSITION_POLICY, {
    ...readCommandInput<Omit<TransitionRecordInput, 'actor' | 'settings'>>(payload),
    actor: resolveActor(context),
    // Settings always come from the workspace, never from the caller.
    settings: readQuotePolicySettings(),
  });

export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.transitionQuotation,
  name: 'transition-quotation',
  description: 'Sends, wins, loses, expires or revises a quotation with required-field and version checks',
  timeoutSeconds: 15,
  handler,
  httpRouteTriggerSettings: { path: '/quotations/transition', httpMethod: 'POST', isAuthRequired: true },
});
