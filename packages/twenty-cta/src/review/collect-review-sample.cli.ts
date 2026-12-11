import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';

import { parseImapSettings } from '../connectors/imap/imap-settings.js';
import { openReadOnlyImapSession } from '../connectors/imap/read-only-imap-session.js';
import { resolveCredentialReference } from '../platform/credentials/credential-reference.js';
import { collectFromEmlDirectory, collectFromImap } from './collect-review-sample.js';

const USAGE = `Usage:
  yarn review:collect --eml-dir <folder of .eml files> --out sample.json [--limit 50]
  yarn review:collect --imap-settings '<json>' --password-ref env:CTA_ZOHO_MAIL_COM_MAIN --out sample.json [--folder INBOX] [--limit 50]

Writes the review sample for the M2 gate. The mailbox is opened read-only; nothing is marked,
moved or deleted. Excluded-party mail is kept only as a withheld marker.`;

const { values } = parseArgs({
  options: {
    'eml-dir': { type: 'string' },
    'imap-settings': { type: 'string' },
    'password-ref': { type: 'string' },
    folder: { type: 'string', default: 'INBOX' },
    limit: { type: 'string', default: '50' },
    out: { type: 'string' },
  },
});

const limit = Number(values.limit);

if (values.out === undefined || !Number.isInteger(limit) || limit < 1 || limit > 500 || (values['eml-dir'] === undefined) === (values['imap-settings'] === undefined)) {
  console.error(USAGE);
  process.exit(2);
}

const cases =
  values['eml-dir'] !== undefined
    ? await collectFromEmlDirectory(values['eml-dir'], limit)
    : await collectFromImap({
        openSession: openReadOnlyImapSession,
        settings: parseImapSettings(JSON.parse(values['imap-settings'] as string)),
        password: resolveCredentialReference(values['password-ref'] ?? 'env:CTA_ZOHO_MAIL_COM_MAIN'),
        folder: values.folder,
        limit,
      });

await writeFile(values.out, `${JSON.stringify(cases, null, 1)}\n`);
console.log(`Wrote ${cases.length} emails to ${values.out} (${cases.filter((reviewCase) => reviewCase.withheld !== undefined).length} withheld).`);
