import { defineLogicFunction } from 'twenty-sdk/define';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { expireDocuments } from 'src/domain/product-documents';
import { GraphqlCrmGateway } from 'src/gateway/graphql-crm-gateway';

const handler = () => expireDocuments(new GraphqlCrmGateway());

export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.expireProductDocuments,
  name: 'expire-product-documents',
  description: 'Marks product documents EXPIRED once their valid-until day has passed in India',
  timeoutSeconds: 120,
  handler,
  // 05:35 IST, before the 08:15 digest.
  cronTriggerSettings: { pattern: '5 0 * * *' },
  httpRouteTriggerSettings: { path: '/product-documents/expire', httpMethod: 'POST', isAuthRequired: true },
});
