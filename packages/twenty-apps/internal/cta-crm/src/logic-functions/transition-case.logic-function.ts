import { defineLogicFunction } from 'twenty-sdk/define';
import type { LogicFunctionExecutionContext } from 'twenty-sdk/logic-function';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { createCaseTransitionPolicy } from 'src/domain/service-case-policy';
import { transitionRecord, type TransitionRecordInput } from 'src/domain/transition-record.command';
import { GraphqlCrmGateway } from 'src/gateway/graphql-crm-gateway';

import { readCommandInput } from './read-command-input';
import { readServiceCalendar } from './read-service-calendar';
import { resolveActor } from './resolve-actor';

const handler = (payload: unknown, context: LogicFunctionExecutionContext) =>
  transitionRecord(new GraphqlCrmGateway(), createCaseTransitionPolicy(readServiceCalendar()), {
    ...readCommandInput<Omit<TransitionRecordInput, 'actor' | 'settings'>>(payload),
    actor: resolveActor(context),
  });

export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.transitionCase,
  name: 'transition-case',
  description: 'Assigns, waits on customer, resolves, closes or reopens a case with SLA clock rules',
  timeoutSeconds: 15,
  handler,
  httpRouteTriggerSettings: { path: '/cases/transition', httpMethod: 'POST', isAuthRequired: true },
});
