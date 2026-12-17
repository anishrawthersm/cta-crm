import { parseArgs } from 'node:util';

import { z } from 'zod';

import { pauseRequestSchema, resumeRequestSchema, settingsChangeSchema } from '../../domain/policy/operator-controls.js';
import { createDatabasePool } from '../database/create-database-pool.js';
import { changePause, listSettingsVersions, previewSettingsChange, publishSettingsPreview } from './operator-settings.store.js';
import { readOperatorStatus } from './operator-status.js';

const USAGE = `Usage (all need --workspace <uuid>):
  yarn controls status
  yarn controls pause --all --reason "stop everything" --by anish
  yarn controls pause --channel email|whatsapp|sms|telegram|wechat --reason "..." --by anish
  yarn controls pause --sender info@centraltradeagency.co.in --reason "..." --by anish   (or a connection id)
  yarn controls pause --campaign dec-price-list --reason "..." --by anish
  yarn controls resume --all --by anish            (same target options as pause)
  yarn controls history
  yarn controls preview --cap 10 --by anish        (--cap none removes the lower cap)
  yarn controls preview --restore 3 --by anish
  yarn controls publish --preview <id> --note "why" --by anish

Pauses act at once and wait, never drop, held sends. Other changes are previewed, then published.`;

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    workspace: { type: 'string' }, all: { type: 'boolean' }, channel: { type: 'string' }, sender: { type: 'string' }, campaign: { type: 'string' },
    reason: { type: 'string' }, by: { type: 'string' }, cap: { type: 'string' }, restore: { type: 'string' }, preview: { type: 'string' }, note: { type: 'string' },
  },
});

const command = positionals[0];
if (values.workspace === undefined || command === undefined) {
  console.error(USAGE);
  process.exit(2);
}

if (['preview', 'publish'].includes(command) && (values.by === undefined || (command === 'publish' && (values.note === undefined || values.preview === undefined)))) {
  console.error(USAGE);
  process.exit(2);
}

const target = () => {
  if (values.all === true) return { scope: 'workspace' };
  if (values.channel !== undefined) return { scope: 'channel', target: values.channel };
  if (values.sender !== undefined) return { scope: 'sender', target: values.sender };
  if (values.campaign !== undefined) return { scope: 'campaign', target: values.campaign };
  return {};
};

const pool = createDatabasePool();
const workspaceId = values.workspace;
const principal = 'cli';

try {
  switch (command) {
    case 'status':
      console.log(JSON.stringify(await readOperatorStatus(pool, workspaceId, { environment: process.env, aiEnabled: process.env.CTA_AI_ENABLED === 'true', now: new Date() }), null, 2));
      break;
    case 'pause': {
      const { actor, reason, ...pause } = pauseRequestSchema.parse({ ...target(), reason: values.reason, actor: values.by });
      console.log(await changePause(pool, workspaceId, { kind: 'pause', target: pause, reason, actor, principal }));
      break;
    }
    case 'resume': {
      const { actor, reason, ...pause } = resumeRequestSchema.parse({ ...target(), reason: values.reason, actor: values.by });
      console.log(await changePause(pool, workspaceId, { kind: 'resume', target: pause, reason, actor, principal }));
      break;
    }
    case 'history':
      console.table((await listSettingsVersions(pool, workspaceId)).map((version) => ({
        version: version.version, kind: version.changeKind, by: version.createdBy, at: version.createdAt, note: version.note, changes: version.diff.map((line) => line.path).join(', '),
      })));
      break;
    case 'preview': {
      const actor = values.by as string;
      const result = values.restore === undefined
        ? await previewSettingsChange(pool, workspaceId, { change: settingsChangeSchema.parse({ emailDailyExternalCap: values.cap === 'none' ? null : Number(values.cap) }), actor })
        : await previewSettingsChange(pool, workspaceId, { restoreVersion: Number(values.restore), actor });
      console.log(JSON.stringify(result, null, 2));
      if (result.outcome === 'previewed') console.log(`Publish with: yarn controls publish --workspace ${workspaceId} --preview ${result.previewId} --note "..." --by ${actor}`);
      break;
    }
    case 'publish':
      console.log(await publishSettingsPreview(pool, workspaceId, values.preview as string, { actor: values.by as string, note: values.note as string, principal }));
      break;
    default:
      console.error(USAGE);
      process.exitCode = 2;
  }
} catch (error) {
  if (!(error instanceof z.ZodError)) throw error;
  console.error(error.issues.map((issue) => `${issue.path.join('.') || 'input'}: ${issue.message}`).join('\n'));
  process.exitCode = 2;
} finally {
  await pool.end();
}
