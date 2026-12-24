import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';

import { RestApiClient } from 'twenty-client-sdk/rest';

import { GraphqlCrmGateway } from 'src/gateway/graphql-crm-gateway';
import { toCsv } from 'src/vendors/desk/vendor-report';
import { EMPTY_TEAM } from 'src/vendors/domain/vendor-team';
import { importVendors } from 'src/vendors/import/import-vendors';
import { readVendorSettings } from 'src/vendors/logic-functions/read-vendor-settings';

const USAGE = `Usage: yarn vendors:import --file <vendors.csv> [--system Tally] [--apply]

Without --apply this is a trial: it reads the sheet and the Twenty at TWENTY_API_URL and changes
nothing. The report lists every line and is written to import-reports/ (git-ignored).`;

const main = async () => {
  const { values } = parseArgs({ options: { file: { type: 'string' }, system: { type: 'string', default: 'Tally' }, apply: { type: 'boolean', default: false } } });
  if (values.file === undefined) {
    console.error(USAGE);
    process.exitCode = 2;
    return;
  }

  const gateway = new GraphqlCrmGateway(new RestApiClient({ baseUrl: process.env.TWENTY_API_URL, token: process.env.TWENTY_API_KEY }));
  const result = await importVendors({ csv: await readFile(values.file, 'utf8'), system: values.system, isTrial: !values.apply }, { gateway, actor: { id: 'system', name: 'Vendor import', isPerson: false }, team: EMPTY_TEAM, settings: readVendorSettings(), now: new Date() });

  await mkdir('import-reports', { recursive: true });
  const reportPath = join('import-reports', `${basename(values.file, '.csv')}.${values.apply ? 'applied' : 'trial'}.csv`);
  await writeFile(reportPath, toCsv(['Line', 'Vendor', 'Outcome', 'Detail'], result.rows.map((row) => [row.row, row.vendor, row.outcome, row.detail])));
  console.log(`${result.isTrial ? 'Trial run, nothing was changed.' : 'Done.'} ${result.rows.length} lines: ${result.counts.NEW} new, ${result.counts.CHANGED} changed, ${result.counts.SAME} the same, ${result.counts.SET_ASIDE} set aside.`);
  if (result.ignoredHeaders.length > 0) console.log(`Columns not used: ${result.ignoredHeaders.join(', ')}`);
  console.log(`Every line is in ${reportPath}`);
};

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
