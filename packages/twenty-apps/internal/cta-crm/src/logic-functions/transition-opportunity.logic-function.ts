import { defineLogicFunction } from 'twenty-sdk/define';
import type { LogicFunctionExecutionContext } from 'twenty-sdk/logic-function';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { OPPORTUNITY_TRANSITION_POLICY } from 'src/domain/opportunity-transitions';
import { transitionRecord, type TransitionRecordInput } from 'src/domain/transition-record.command';
import { GraphqlCrmGateway } from 'src/gateway/graphql-crm-gateway';

import { readCommandInput } from './read-command-input';
import { resolveActor } from './resolve-actor';

// Moves a deal between stages, wins it (CUSTOMER) or loses it (LOST); closing needs fields.closeReason.
const handler = (payload: unknown, context: LogicFunctionExecutionContext) =>
  transitionRecord(new GraphqlCrmGateway(), OPPORTUNITY_TRANSITION_POLICY, {
    ...readCommandInput<Omit<TransitionRecordInput, 'actor'>>(payload),
    actor: resolveActor(context),
  });

export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.transitionOpportunity,
  name: 'transition-opportunity',
  description: 'Moves a deal to another stage, or closes it as won or lost with a reason, under the versioned stage gates',
  timeoutSeconds: 15,
  handler,
  httpRouteTriggerSettings: { path: '/opportunities/transition', httpMethod: 'POST', isAuthRequired: true },
});
