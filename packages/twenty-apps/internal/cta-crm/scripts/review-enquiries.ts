import { readFile, writeFile } from 'node:fs/promises';

import { parse } from 'csv-parse/sync';

import type { CatalogueProduct } from 'src/domain/enquiry-classifier';
import { parseArgs } from 'node:util';

import {
  buildReviewSheet,
  formatReviewReport,
  readReviewedSheet,
  scoreReview,
  toLabelledDataset,
  type ReviewCase,
} from 'src/review/enquiry-review';

const USAGE = `Usage:
  yarn review:sheet --sample sample.json --out review.csv [--catalogue products.csv]
  yarn review:score --sample sample.json --sheet review.csv [--report review-report.md] [--dataset labelled.json]

sample.json comes from \`yarn review:collect\` in packages/twenty-cta. Fill correct_class,
correct_product and correct_quantity_kg only where the prediction is wrong; blank means agree.
--catalogue is a CSV with a name column (and optionally botanical), so products are matched
by name. Everything stays on this computer; nothing is sent anywhere.`;

const readCatalogue = async (path: string): Promise<CatalogueProduct[]> =>
  (parse(await readFile(path, 'utf8'), { columns: true, skip_empty_lines: true, trim: true, bom: true }) as Record<string, string>[])
    .filter((row) => (row.name ?? '') !== '')
    .map((row, index) => ({ id: `catalogue-${index + 1}`, name: row.name as string, botanical: row.botanical ?? null }));

const main = async () => {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { catalogue: { type: 'string' }, sample: { type: 'string' }, out: { type: 'string' }, sheet: { type: 'string' }, report: { type: 'string' }, dataset: { type: 'string' } },
  });

  const command = positionals[0];

  if (values.sample === undefined || (command === 'sheet' && values.out === undefined) || (command === 'score' && values.sheet === undefined) || !['sheet', 'score'].includes(command ?? '')) {
    console.error(USAGE);
    process.exit(2);
  }

  const cases = JSON.parse(await readFile(values.sample, 'utf8')) as ReviewCase[];

  if (command === 'sheet') {
    await writeFile(values.out as string, buildReviewSheet(cases, values.catalogue === undefined ? [] : await readCatalogue(values.catalogue)));
    console.log(`Wrote ${cases.length} rows to ${values.out}. Open it in a spreadsheet, correct what is wrong, save as CSV.`);
  } else {
    const { rows, errors } = readReviewedSheet(await readFile(values.sheet as string, 'utf8'));
    const report = scoreReview(rows, errors);
    const markdown = formatReviewReport(report);

    console.log(markdown);
    if (values.report !== undefined) await writeFile(values.report, `${markdown}\n`);
    if (values.dataset !== undefined) await writeFile(values.dataset, `${JSON.stringify(toLabelledDataset(cases, rows), null, 1)}\n`);
    process.exitCode = report.passed ? 0 : 1;
  }
};

void main();
