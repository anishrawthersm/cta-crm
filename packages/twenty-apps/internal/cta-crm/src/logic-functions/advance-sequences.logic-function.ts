import { defineLogicFunction } from 'twenty-sdk/define';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { advanceSequences } from 'src/domain/sequence.commands';
import { GraphqlCrmGateway } from 'src/gateway/graphql-crm-gateway';

import { createCtaEmailQueue } from './queue-email-via-cta';
import { readServiceCalendar } from './read-service-calendar';

const handler = async () => ({ ok: true, ...(await advanceSequences(new GraphqlCrmGateway(), { queueEmail: createCtaEmailQueue() }, new Date(), readServiceCalendar())) });

export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.advanceSequences,
  name: 'advance-sequences',
  description: 'Runs due sequence steps after checking stop rules (reply, conversion, changed definition)',
  timeoutSeconds: 120,
  handler,
  cronTriggerSettings: { pattern: '5 * * * *' },
  httpRouteTriggerSettings: { path: '/sequences/advance', httpMethod: 'POST', isAuthRequired: true },
});
