import { defineLogicFunction } from 'twenty-sdk/define';
import type { LogicFunctionExecutionContext } from 'twenty-sdk/logic-function';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { mergeRecords, type MergeRecordsInput } from 'src/domain/merge-records.command';
import { GraphqlCrmGateway } from 'src/gateway/graphql-crm-gateway';

import { readCommandInput } from './read-command-input';
import { resolveActor } from './resolve-actor';

const handler = (payload: unknown, context: LogicFunctionExecutionContext) => mergeRecords(new GraphqlCrmGateway(), { ...readCommandInput<Omit<MergeRecordsInput, 'actor'>>(payload), actor: resolveActor(context) });

export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.mergeCompanies,
  name: 'merge-records',
  description: 'Merges duplicate companies or people with a dry-run preview and a merge audit entry',
  timeoutSeconds: 30,
  handler,
  httpRouteTriggerSettings: { path: '/records/merge', httpMethod: 'POST', isAuthRequired: true },
});
