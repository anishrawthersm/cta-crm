import { defineLogicFunction } from 'twenty-sdk/define';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { openCase, type OpenCaseInput } from 'src/domain/open-case.command';
import { GraphqlCrmGateway } from 'src/gateway/graphql-crm-gateway';

import { readCommandInput } from './read-command-input';
import { readServiceCalendar } from './read-service-calendar';

const handler = (payload: unknown) =>
  openCase(new GraphqlCrmGateway(), readCommandInput<OpenCaseInput>(payload), { calendar: readServiceCalendar() });

export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.openCase,
  name: 'open-case',
  description: 'Opens one service case per source message, routed to a queue with SLA due dates',
  timeoutSeconds: 15,
  handler,
  httpRouteTriggerSettings: { path: '/cases/open', httpMethod: 'POST', isAuthRequired: true },
});
