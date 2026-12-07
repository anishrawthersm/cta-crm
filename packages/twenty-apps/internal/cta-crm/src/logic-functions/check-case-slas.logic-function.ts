import { defineLogicFunction } from 'twenty-sdk/define';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { checkCaseSlas } from 'src/domain/check-case-slas';
import { GraphqlCrmGateway } from 'src/gateway/graphql-crm-gateway';

import { readServiceCalendar } from './read-service-calendar';

const handler = async () => ({ ok: true, ...(await checkCaseSlas(new GraphqlCrmGateway(), new Date(), readServiceCalendar())) });

export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.checkCaseSlas,
  name: 'check-case-slas',
  description: 'Marks service cases whose first response or resolution is past due',
  timeoutSeconds: 60,
  handler,
  cronTriggerSettings: { pattern: '*/15 * * * *' },
  httpRouteTriggerSettings: { path: '/cases/check-slas', httpMethod: 'POST', isAuthRequired: true },
});
