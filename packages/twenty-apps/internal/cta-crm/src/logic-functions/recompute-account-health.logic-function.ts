import { defineLogicFunction } from 'twenty-sdk/define';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { planHealthUpdates } from 'src/domain/account-health';
import { findHierarchyProblems } from 'src/domain/account-hierarchy';
import { fail } from 'src/domain/command-result';
import { GraphqlCrmGateway } from 'src/gateway/graphql-crm-gateway';

import { readCommandInput } from './read-command-input';

// Daily for every company, or on demand for one ({ companyId }). The cron payload has no body.
const handler = async (payload: unknown) => {
  const input = readCommandInput<{ companyId?: string } | undefined>(payload);
  const companyId = typeof input?.companyId === 'string' && input.companyId !== '' ? input.companyId : undefined;
  const gateway = new GraphqlCrmGateway();
  const now = new Date();
  const companies = await gateway.listRecords('company', 2000);
  if (companyId !== undefined && !companies.some((company) => company.id === companyId)) return fail('NOT_FOUND', `company ${companyId} not found`);

  const updates = planHealthUpdates(
    companies,
    {
      interactions: await gateway.listRecords('interaction', 2000),
      enquiries: await gateway.listRecords('enquiry', 2000),
      quotations: await gateway.listRecords('quotation', 2000),
      serviceCases: await gateway.listRecords('serviceCase', 2000),
      opportunities: await gateway.listRecords('opportunity', 2000),
    },
    now,
    companyId,
  );
  // About 70 ms a write on a local server: 2,000 companies take under three minutes.
  for (const update of updates) await gateway.updateRecord('company', update.companyId, update.patch);

  return {
    ok: true,
    computedAt: now.toISOString(),
    companies: updates.length,
    bands: updates.reduce<Record<string, number>>((bands, update) => ({ ...bands, [update.health.band]: (bands[update.health.band] ?? 0) + 1 }), {}),
    fellIntoAtRisk: updates.filter((update) => update.fellIntoAtRisk).map((update) => ({ companyId: update.companyId, name: update.name, score: update.health.score })),
    hierarchyProblems: findHierarchyProblems(companies),
    ...(companyId === undefined ? {} : { health: updates[0]?.health }),
  };
};

export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.recomputeAccountHealth,
  name: 'recompute-account-health',
  description: 'Works out each company health score from its signals and stores it with the time it was computed',
  timeoutSeconds: 300,
  handler,
  // 07:45 IST, before the daily digest reads the bands.
  cronTriggerSettings: { pattern: '15 2 * * *' },
  httpRouteTriggerSettings: { path: '/companies/health', httpMethod: 'POST', isAuthRequired: true },
});
