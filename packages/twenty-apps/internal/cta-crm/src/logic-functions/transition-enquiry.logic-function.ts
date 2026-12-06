import { defineLogicFunction } from 'twenty-sdk/define';
import type { LogicFunctionExecutionContext } from 'twenty-sdk/logic-function';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { ENQUIRY_TRANSITION_POLICY } from 'src/domain/enquiry-transitions';
import { transitionRecord, type TransitionRecordInput } from 'src/domain/transition-record.command';
import { GraphqlCrmGateway } from 'src/gateway/graphql-crm-gateway';

import { readCommandInput } from './read-command-input';
import { resolveActor } from './resolve-actor';

const handler = (payload: unknown, context: LogicFunctionExecutionContext) =>
  transitionRecord(new GraphqlCrmGateway(), ENQUIRY_TRANSITION_POLICY, {
    ...readCommandInput<Omit<TransitionRecordInput, 'actor'>>(payload),
    actor: resolveActor(context),
  });

export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.transitionEnquiry,
  name: 'transition-enquiry',
  description: 'Moves an enquiry to another status under the versioned enquiry rules',
  timeoutSeconds: 15,
  handler,
  httpRouteTriggerSettings: { path: '/enquiries/transition', httpMethod: 'POST', isAuthRequired: true },
});
