import { defineLogicFunction } from 'twenty-sdk/define';

import { createEngineClient } from 'src/command/engine-client';
import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { GraphqlCrmGateway } from 'src/gateway/graphql-crm-gateway';
import { healthCatalogue, runHealthChecks } from 'src/health/health-checks';

import { readQuotePolicySettings } from './read-app-settings';
import { readCommandInput } from './read-command-input';

// Read-only self-tests behind the "CRM health and demo" dashboard; safe to run at any time.
const handler = async (payload: unknown) => {
  const { check } = readCommandInput<{ check?: string }>(payload ?? {});
  const results = await runHealthChecks({ gateway: new GraphqlCrmGateway(), engine: createEngineClient(), settings: readQuotePolicySettings(), now: new Date() }, check);
  return { checks: healthCatalogue(), results };
};

export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.crmHealth,
  name: 'crm-health',
  description: 'Runs safe self-tests for each CRM function and reports a plain-language status',
  timeoutSeconds: 60,
  handler,
  httpRouteTriggerSettings: { path: '/health', httpMethod: 'POST', isAuthRequired: true },
});
