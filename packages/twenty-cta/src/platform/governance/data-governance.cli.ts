import { parseArgs } from 'node:util';

import { readPayloadCipher } from '../crypto/payload-cipher.js';
import { createDatabasePool } from '../database/create-database-pool.js';
import { appendErasureLog, encodeErasureLogEntry, eraseSubject, receiptKeyReport, reencryptReceipts, replayErasureLog } from './erasure.service.js';

const USAGE = `Usage:
  yarn data:erase --workspace <uuid> [--email a@b.com] [--phone 98765 43210] --log /secure/erasures.jsonl
  yarn data:replay-erasures --log /secure/erasures.jsonl          (after restoring a backup)
  yarn keys:report --workspace <uuid>
  yarn keys:reencrypt --workspace <uuid>                           (after putting a new key first in CTA_PAYLOAD_ENCRYPTION_KEYS)

Keep the erasure log outside the database and its backups. It holds identifiers encrypted with
the payload key, so CTA_PAYLOAD_ENCRYPTION_KEYS must include the key each entry names.`;

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { workspace: { type: 'string' }, email: { type: 'string' }, phone: { type: 'string' }, log: { type: 'string' } },
});

const command = positionals[0];
const cipher = readPayloadCipher();
const pool = createDatabasePool();

const fail = (message: string) => {
  console.error(`${message}\n\n${USAGE}`);
  process.exitCode = 2;
};

try {
  if (command === 'erase') {
    if (values.workspace === undefined || values.log === undefined || (values.email === undefined && values.phone === undefined)) fail('erase needs --workspace, --log and --email or --phone');
    else if (cipher === undefined) fail('CTA_PAYLOAD_ENCRYPTION_KEYS must be set so the erasure log can be written encrypted');
    else {
      const subject = { ...(values.email === undefined ? {} : { email: values.email }), ...(values.phone === undefined ? {} : { phone: values.phone }) };
      const entry = encodeErasureLogEntry(values.workspace, subject, cipher);
      await appendErasureLog(values.log, entry);
      console.log(JSON.stringify({ requestId: entry.requestId, counts: await eraseSubject(pool, values.workspace, subject, cipher) }, null, 2));
    }
  } else if (command === 'replay') {
    if (values.log === undefined || cipher === undefined) fail('replay needs --log and CTA_PAYLOAD_ENCRYPTION_KEYS');
    else console.log(JSON.stringify(await replayErasureLog(pool, values.log, cipher), null, 2));
  } else if (command === 'report') {
    if (values.workspace === undefined) fail('report needs --workspace');
    else console.log(await receiptKeyReport(pool, values.workspace));
  } else if (command === 'reencrypt') {
    if (values.workspace === undefined || cipher === undefined) fail('reencrypt needs --workspace and CTA_PAYLOAD_ENCRYPTION_KEYS');
    else {
      let total = 0;
      for (let batch = await reencryptReceipts(pool, values.workspace, cipher); batch > 0; batch = await reencryptReceipts(pool, values.workspace, cipher)) total += batch;
      console.log(`Re-encrypted ${total} receipts with key ${cipher.activeKeyId}.`, await receiptKeyReport(pool, values.workspace));
    }
  } else {
    fail('Unknown command');
  }
} finally {
  await pool.end();
}
