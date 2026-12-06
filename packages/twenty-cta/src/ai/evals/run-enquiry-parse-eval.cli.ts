import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';

import { createDatabasePool } from '../../platform/database/create-database-pool.js';
import { resolveCredentialReference } from '../../platform/credentials/credential-reference.js';
import { createLogger } from '../../platform/logging/logger.js';
import { createAiGateway, readAiGatewayConfig } from '../ai-gateway.js';
import { parseModelPrices } from '../model-catalog.js';
import { createAnthropicMessagesProvider } from '../providers/anthropic-messages.provider.js';
import { runEnquiryParseEval, type EnquiryEvalCase } from './run-enquiry-parse-eval.js';

// Usage: yarn ai:eval --dataset <labelled.json> --workspace <uuid>
// Spends real AI budget through the gateway; the workspace's monthly budget applies.
const { values } = parseArgs({ options: { dataset: { type: 'string' }, workspace: { type: 'string' } } });

if (values.dataset === undefined || values.workspace === undefined) {
  console.error('Usage: yarn ai:eval --dataset <labelled.json> --workspace <uuid>');
  process.exit(2);
}

const pool = createDatabasePool();

try {
  const gateway = createAiGateway({
    pool,
    provider: createAnthropicMessagesProvider({ apiKey: resolveCredentialReference('env:CTA_ANTHROPIC_API_KEY') }),
    config: readAiGatewayConfig(process.env, parseModelPrices(process.env.CTA_AI_MODEL_PRICES)),
    logger: createLogger({ service: 'cta-ai-eval' }),
  });
  const cases = JSON.parse(await readFile(values.dataset, 'utf8')) as EnquiryEvalCase[];
  const report = await runEnquiryParseEval(gateway, values.workspace, cases);

  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.passed ? 0 : 1;
} finally {
  await pool.end();
}
