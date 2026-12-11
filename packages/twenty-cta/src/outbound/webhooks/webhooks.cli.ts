import { parseArgs } from 'node:util';

import { createDatabasePool } from '../../platform/database/create-database-pool.js';
import { createWebhookSubscription, finishWebhookRotation, listWebhookSubscriptions, rotateWebhookSecret, setWebhookActive } from './webhook.service.js';

const USAGE = `Usage (all need --workspace <uuid>):
  yarn webhooks add --name purchase-agent --url https://agents.example/cta --events comm.delivery.*,comm.consent.changed --secret-ref env:CTA_WEBHOOK_SECRET_PURCHASE [--include-content]
  yarn webhooks list
  yarn webhooks rotate --name purchase-agent --secret-ref env:CTA_WEBHOOK_SECRET_PURCHASE_2
  yarn webhooks finish-rotation --name purchase-agent
  yarn webhooks disable|enable --name purchase-agent

Secrets are references to environment variables, never values. Message text and addresses are
left out of payloads unless --include-content is given.`;

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    workspace: { type: 'string' }, name: { type: 'string' }, url: { type: 'string' }, events: { type: 'string' },
    'secret-ref': { type: 'string' }, 'include-content': { type: 'boolean', default: false },
  },
});

const command = positionals[0];
if (values.workspace === undefined || command === undefined) {
  console.error(USAGE);
  process.exit(2);
}

const pool = createDatabasePool();
const workspaceId = values.workspace;
const name = values.name ?? '';

try {
  switch (command) {
    case 'add':
      console.log(await createWebhookSubscription(pool, workspaceId, { name, url: values.url ?? '', eventTypes: (values.events ?? '').split(',').map((type) => type.trim()).filter(Boolean), secretRef: values['secret-ref'] ?? '', includeContent: values['include-content'] }));
      break;
    case 'list':
      console.table(await listWebhookSubscriptions(pool, workspaceId));
      break;
    case 'rotate':
      console.log(await rotateWebhookSecret(pool, workspaceId, name, values['secret-ref'] ?? '') ? 'Rotating: both secrets sign until finish-rotation.' : 'No such subscription.');
      break;
    case 'finish-rotation':
      console.log(await finishWebhookRotation(pool, workspaceId, name) ? 'Only the new secret signs now.' : 'No such subscription.');
      break;
    case 'disable':
    case 'enable':
      console.log(await setWebhookActive(pool, workspaceId, name, command === 'enable') ? `Subscription ${command}d.` : 'No such subscription.');
      break;
    default:
      console.error(USAGE);
      process.exitCode = 2;
  }
} finally {
  await pool.end();
}
