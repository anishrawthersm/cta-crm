import { defineLogicFunction } from 'twenty-sdk/define';
import type { LogicFunctionExecutionContext } from 'twenty-sdk/logic-function';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { fail } from 'src/domain/command-result';
import { enrollInSequence, publishSequence, reviseSequence, stopEnrollment } from 'src/domain/sequence.commands';
import { GraphqlCrmGateway } from 'src/gateway/graphql-crm-gateway';

import { readCommandInput } from './read-command-input';
import { resolveActor } from './resolve-actor';

type ManageSequenceInput =
  | { action: 'publish' | 'revise'; sequenceId: string }
  | { action: 'enroll'; versionKey: string; personId: string }
  | { action: 'stop'; enrollmentId: string; reason: string };

const handler = (payload: unknown, context: LogicFunctionExecutionContext) => {
  const gateway = new GraphqlCrmGateway();
  const actor = resolveActor(context);
  const input = readCommandInput<ManageSequenceInput>(payload);

  switch (input.action) {
    case 'publish':
      return publishSequence(gateway, { sequenceId: input.sequenceId, actor });
    case 'revise':
      return reviseSequence(gateway, { sequenceId: input.sequenceId });
    case 'enroll':
      return enrollInSequence(gateway, { versionKey: input.versionKey, personId: input.personId, actor });
    case 'stop':
      return stopEnrollment(gateway, { enrollmentId: input.enrollmentId, reason: input.reason, actor });
    default:
      return fail('VALIDATION_FAILED', 'action must be publish, revise, enroll or stop');
  }
};

export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.manageSequence,
  name: 'manage-sequence',
  description: 'Publishes or revises a sequence version, enrolls a contact, or stops an enrollment',
  timeoutSeconds: 15,
  handler,
  httpRouteTriggerSettings: { path: '/sequences/manage', httpMethod: 'POST', isAuthRequired: true },
});
