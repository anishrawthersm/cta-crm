import { defineLogicFunction } from 'twenty-sdk/define';
import type { LogicFunctionExecutionContext } from 'twenty-sdk/logic-function';

import { readCommandPermissions } from 'src/command/approval-binding';
import { createEngineClient } from 'src/command/engine-client';
import { handleCommand, type CommandRequest } from 'src/command/run-command';
import { COMMAND_UI_IDS, LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { GraphqlCrmGateway } from 'src/gateway/graphql-crm-gateway';

import { readQuotePolicySettings } from './read-app-settings';
import { readCommandInput } from './read-command-input';
import { readServiceCalendar } from './read-service-calendar';
import { resolveActor } from './resolve-actor';

const handler = (payload: unknown, context: LogicFunctionExecutionContext) =>
  handleCommand(readCommandInput<CommandRequest>(payload ?? {}), {
    gateway: new GraphqlCrmGateway(),
    actor: resolveActor(context),
    now: new Date(),
    settings: readQuotePolicySettings(),
    calendar: readServiceCalendar(),
    engine: createEngineClient(),
    permissions: readCommandPermissions(process.env.CTA_COMMAND_ACTOR_LIMITS),
  });

// One entry point for every owner command (ADR 0009): the chat panel, Twenty's AI agent and any
// MCP client call this. Changes come back as proposals and run only after "yes".
export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.crmCommand,
  name: 'crm-command',
  description:
    'Do anything in the CTA CRM from plain words: ask about enquiries, quotes, suppliers, cases and orders, or record and change them. ' +
    'Changes are returned as a preview with a proposalId and an approval, and only happen after the user says yes: send {"text":"yes"}, or {"confirm":proposalId,"approval":<the approval returned with that preview, unchanged>}. ' +
    'A changed, expired or outdated proposal is refused and needs a fresh preview.',
  timeoutSeconds: 60,
  handler,
  httpRouteTriggerSettings: { path: '/command', httpMethod: 'POST', isAuthRequired: true },
  toolTriggerSettings: {
    frontComponentUniversalIdentifier: COMMAND_UI_IDS.talkToCrmFrontComponent,
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: "The user's request in their own words, or yes / no to answer a preview" },
        confirm: { type: 'string', description: 'proposalId to carry out, only after the user explicitly agreed' },
        approval: {
          type: 'object',
          description: 'The approval object returned with the preview, sent back unchanged with confirm',
          properties: { argumentsHash: { type: 'string' }, revision: { type: 'string' }, expiresAt: { type: 'string' } },
        },
        cancel: { type: 'string', description: 'proposalId to cancel' },
      },
    },
  },
});
