import { defineLogicFunction } from 'twenty-sdk/define';
import type { LogicFunctionExecutionContext } from 'twenty-sdk/logic-function';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { convertEnquiry, type ConvertEnquiryInput } from 'src/domain/convert-enquiry.command';
import { GraphqlCrmGateway } from 'src/gateway/graphql-crm-gateway';

import { readCommandInput } from './read-command-input';
import { resolveActor } from './resolve-actor';

const handler = (payload: unknown, context: LogicFunctionExecutionContext) => convertEnquiry(new GraphqlCrmGateway(), { ...readCommandInput<Omit<ConvertEnquiryInput, 'actor'>>(payload), actor: resolveActor(context) });

export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.convertEnquiry,
  name: 'convert-enquiry',
  description: 'Converts an enquiry once: links or creates the buyer and contact and creates one opportunity',
  timeoutSeconds: 30,
  handler,
  httpRouteTriggerSettings: { path: '/enquiries/convert', httpMethod: 'POST', isAuthRequired: true },
});
