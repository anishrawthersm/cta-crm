import { defineLogicFunction } from 'twenty-sdk/define';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { parseRoutingConfig, routeNewEnquiries } from 'src/domain/lead-routing';
import { GraphqlCrmGateway } from 'src/gateway/graphql-crm-gateway';

const handler = async () => {
  const { config, errors } = parseRoutingConfig(process.env.CTA_ROUTING_RULES);

  if (config === undefined) {
    return { ok: errors.length === 0, routed: false, reason: errors.length === 0 ? 'CTA_ROUTING_RULES is empty' : 'CTA_ROUTING_RULES is invalid', errors };
  }

  return { ok: true, routed: true, ...(await routeNewEnquiries(new GraphqlCrmGateway(), config)) };
};

export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.routeEnquiries,
  name: 'route-enquiries',
  description: 'Assigns new enquiries to sales owners by the configured rules, with the reason on each enquiry',
  timeoutSeconds: 60,
  handler,
  cronTriggerSettings: { pattern: '*/10 * * * *' },
  httpRouteTriggerSettings: { path: '/enquiries/route', httpMethod: 'POST', isAuthRequired: true },
});
