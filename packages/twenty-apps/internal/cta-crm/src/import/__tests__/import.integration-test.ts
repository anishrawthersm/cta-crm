import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { RestApiClient } from 'twenty-client-sdk/rest';
import { describe, expect, it } from 'vitest';

import { GraphqlCrmGateway } from 'src/gateway/graphql-crm-gateway';

import { applyImport } from '../apply-import';
import { planImport } from '../plan-import';

const csv = readFileSync(fileURLToPath(new URL('../__fixtures__/extract-price.sample.csv', import.meta.url)), 'utf8');

describe('CSV import against a live Twenty test instance', () => {
  it('dry-runs, applies and re-applies the extract price sheet without duplicates', async () => {
    const gateway = new GraphqlCrmGateway(
      new RestApiClient({ baseUrl: process.env.TWENTY_API_URL, token: process.env.TWENTY_API_KEY }),
    );
    const plan = planImport({ preset: 'extract-price', csv, sourceName: `it-${Date.now()}.csv` });

    const dryRun = await applyImport(gateway, plan, { dryRun: true });
    const applied = await applyImport(gateway, plan, { dryRun: false });
    const reapplied = await applyImport(gateway, plan, { dryRun: false });

    expect(dryRun.supplierQuotes).toEqual({ created: 5, existing: 0 });
    expect(applied.supplierQuotes).toEqual({ created: 5, existing: 0 });
    expect(reapplied).toMatchObject({
      companies: { created: 0, existing: 3 },
      products: { created: 0, existing: 5 },
      supplierQuotes: { created: 0, existing: 5 },
    });
  });
});
