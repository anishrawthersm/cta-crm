import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';

import { RestApiClient } from 'twenty-client-sdk/rest';

import { GraphqlCrmGateway } from 'src/gateway/graphql-crm-gateway';
import { applyImport } from 'src/import/apply-import';
import { IMPORT_PRESETS, type ImportPresetName } from 'src/import/import-presets';
import { planImport, summarisePlan } from 'src/import/plan-import';

const USAGE = `Usage: yarn import:csv --preset <${Object.keys(IMPORT_PRESETS).join('|')}> --file <sheet.csv> [--check-crm] [--apply]

Default is a dry run that reads only the CSV. --check-crm also looks up existing records in
the Twenty instance at TWENTY_API_URL (read-only). --apply writes new records there.
Reports are written to import-reports/ (git-ignored).`;

const main = async () => {
  const { values } = parseArgs({
    options: {
      preset: { type: 'string' },
      file: { type: 'string' },
      'check-crm': { type: 'boolean', default: false },
      apply: { type: 'boolean', default: false },
      currency: { type: 'string', default: 'INR' },
    },
  });

  if (values.preset === undefined || values.file === undefined || !(values.preset in IMPORT_PRESETS)) {
    console.error(USAGE);
    process.exitCode = 2;
    return;
  }

  const plan = planImport({
    preset: values.preset as ImportPresetName,
    csv: await readFile(values.file, 'utf8'),
    sourceName: basename(values.file),
    defaultCurrency: values.currency,
  });
  const usesCrm = values['check-crm'] || values.apply;
  const crmResult = usesCrm
    ? await applyImport(
        new GraphqlCrmGateway(new RestApiClient({ baseUrl: process.env.TWENTY_API_URL, token: process.env.TWENTY_API_KEY })),
        plan,
        { dryRun: !values.apply },
      )
    : undefined;

  await mkdir('import-reports', { recursive: true });
  const reportPath = join('import-reports', `${basename(values.file)}.${values.apply ? 'applied' : 'dry-run'}.json`);
  await writeFile(reportPath, JSON.stringify({ summary: summarisePlan(plan), crm: crmResult, plan }, null, 2));

  console.log(JSON.stringify({ summary: summarisePlan(plan), mappedColumns: plan.mappedColumns, unmappedHeaders: plan.unmappedHeaders, crm: crmResult, report: reportPath }, null, 2));
};

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
