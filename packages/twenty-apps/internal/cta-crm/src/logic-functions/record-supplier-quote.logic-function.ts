import { defineLogicFunction } from 'twenty-sdk/define';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { recordSupplierQuote, type RecordSupplierQuoteInput } from 'src/domain/record-supplier-quote.command';
import { GraphqlCrmGateway } from 'src/gateway/graphql-crm-gateway';

import { readCommandInput } from './read-command-input';

const handler = (payload: unknown) => recordSupplierQuote(new GraphqlCrmGateway(), readCommandInput<RecordSupplierQuoteInput>(payload));

export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.recordSupplierQuote,
  name: 'record-supplier-quote',
  description: 'Records a supplier quote from a purchase agent once per source reference',
  timeoutSeconds: 30,
  handler,
  httpRouteTriggerSettings: { path: '/supplier-quotes', httpMethod: 'POST', isAuthRequired: true },
});
