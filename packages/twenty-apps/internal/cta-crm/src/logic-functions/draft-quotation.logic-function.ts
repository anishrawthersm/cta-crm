import { defineLogicFunction } from 'twenty-sdk/define';
import type { LogicFunctionExecutionContext } from 'twenty-sdk/logic-function';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { draftQuotation, type DraftQuotationInput } from 'src/domain/draft-quotation.command';
import { GraphqlCrmGateway } from 'src/gateway/graphql-crm-gateway';

import { readCommandInput } from './read-command-input';
import { resolveActor } from './resolve-actor';

const handler = (payload: unknown, context: LogicFunctionExecutionContext) =>
  draftQuotation(new GraphqlCrmGateway(), { ...readCommandInput<Omit<DraftQuotationInput, 'actor'>>(payload), actor: resolveActor(context) });

export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.draftQuotation,
  name: 'draft-quotation',
  description: 'Drafts a quotation for an enquiry from recent supplier quotes; always saved as Draft',
  timeoutSeconds: 30,
  handler,
  httpRouteTriggerSettings: { path: '/quotations/draft', httpMethod: 'POST', isAuthRequired: true },
});
