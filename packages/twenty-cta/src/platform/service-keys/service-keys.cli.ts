import { parseArgs } from 'node:util';

import { createDatabasePool } from '../database/create-database-pool.js';
import { DEFAULT_KEY_LIFETIME_DAYS, SERVICE_KEY_SCOPES } from './service-key.js';
import { createServiceKey, listServiceKeys, revokeServiceKey } from './service-key.store.js';

const USAGE = `Usage (all need --workspace <uuid>):
  yarn agent-keys create --name purchase-agent --scopes enquiries:write,read-only --by anish [--days ${DEFAULT_KEY_LIFETIME_DAYS}]
  yarn agent-keys list
  yarn agent-keys revoke --name purchase-agent      (or --id <key id>)

Scopes: ${SERVICE_KEY_SCOPES.join(', ')}.
The key is printed once by create; only its hash is stored. Put it in the agent's secret store.`;

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    workspace: { type: 'string' }, name: { type: 'string' }, id: { type: 'string' }, scopes: { type: 'string' },
    days: { type: 'string' }, by: { type: 'string' },
  },
});

const command = positionals[0];
if (values.workspace === undefined || command === undefined) {
  console.error(USAGE);
  process.exit(2);
}

const pool = createDatabasePool();
const workspaceId = values.workspace;

try {
  switch (command) {
    case 'create': {
      const created = await createServiceKey(pool, workspaceId, {
        name: values.name ?? '',
        scopes: (values.scopes ?? '').split(',').map((scope) => scope.trim()).filter(Boolean),
        lifetimeDays: values.days === undefined ? DEFAULT_KEY_LIFETIME_DAYS : Number(values.days),
        createdBy: values.by ?? '',
      });
      console.log(`Key "${created.name}" (${created.id}) expires ${created.expiresAt.toISOString()}.`);
      console.log('Copy it now; it is not shown again:');
      console.log(created.key);
      break;
    }
    case 'list':
      console.table((await listServiceKeys(pool, workspaceId)).map((key) => ({
        name: key.name, id: key.id, scopes: key.scopes.join(','), status: key.status, expires: key.expiresAt.toISOString(), lastUsed: key.lastUsedAt?.toISOString() ?? '', createdBy: key.createdBy,
      })));
      break;
    case 'revoke':
      console.log(await revokeServiceKey(pool, workspaceId, values.id ?? values.name ?? '') ? 'Revoked. The key is refused from the next request.' : 'No live key with that name or id.');
      break;
    default:
      console.error(USAGE);
      process.exitCode = 2;
  }
} finally {
  await pool.end();
}
