import { parseArgs } from 'node:util';

import { createDatabasePool } from '../platform/database/create-database-pool.js';
import { getAiSpendReport, setMonthlyAiBudget } from './ai-budget.service.js';

const USAGE = 'Usage: yarn ai:budget <set|report> --workspace <uuid> [--period YYYY-MM] [--limit <usd>]';

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { workspace: { type: 'string' }, period: { type: 'string' }, limit: { type: 'string' } },
});
const command = positionals[0];
const period = values.period ?? new Date().toISOString().slice(0, 7);
const limit = values.limit === undefined ? undefined : Number(values.limit);

if (values.workspace === undefined || (command !== 'set' && command !== 'report') || (command === 'set' && (limit === undefined || !Number.isFinite(limit) || limit < 0))) {
  console.error(USAGE);
  process.exit(2);
}

const pool = createDatabasePool();

try {
  if (command === 'set') {
    await setMonthlyAiBudget(pool, values.workspace, period, limit as number);
  }
  console.log(JSON.stringify(await getAiSpendReport(pool, values.workspace, period), null, 2));
} finally {
  await pool.end();
}
