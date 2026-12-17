import { randomUUID } from 'node:crypto';
import { appendFile, readFile } from 'node:fs/promises';

import type { Pool, PoolClient } from 'pg';

import { contactPointKey, normalizePhoneE164 } from '../../domain/consent/contact-point-key.js';
import { pseudonymousKey } from '../../domain/lead-capture/web-enquiry.js';
import type { PayloadCipher } from '../crypto/payload-cipher.js';
import { withTenantTransaction } from '../database/tenant-transaction.js';
import { receiptAssociatedData } from '../inbound/receipt-store.js';

// Spec R-3-9: erase a person's email address or phone number from everything the CTA engine
// keeps; sends still waiting for them are cancelled. Records in Twenty itself (people,
// enquiries) are erased with Twenty's own delete. What each table loses:
// docs/cta/guides/erasure-and-keys.md.

export type ErasureSubject = { email?: string; phone?: string };
export type ErasureCounts = {
  receipts: number;
  outboxEvents: number;
  webhookDeliveries: number;
  emailAttempts: number;
  messageAttempts: number;
  consentEvidence: number;
  suppressionEvidence: number;
  emailVerifications: number;
  leadSubmissions: number;
};

const ERASED_TEXT = '[erased]';

// Every spelling a stored payload could hold for the subject.
export const erasureNeedles = (subject: ErasureSubject): string[] => {
  const needles = new Set<string>();
  const email = subject.email?.trim().toLowerCase();
  if (email !== undefined && email.includes('@')) needles.add(email);

  const phone = subject.phone === undefined ? undefined : normalizePhoneE164(subject.phone);
  if (phone !== undefined) {
    needles.add(phone);
    needles.add(phone.slice(1));
    if (phone.startsWith('+91')) needles.add(phone.slice(3));
  }
  if (needles.size === 0) throw new Error('Give an email address or a phone number to erase');

  return [...needles];
};

const consentKeys = (subject: ErasureSubject) =>
  [
    subject.email === undefined ? undefined : contactPointKey({ channel: 'email', email: subject.email }),
    subject.phone === undefined ? undefined : contactPointKey({ channel: 'sms', phone: subject.phone }),
    subject.phone === undefined ? undefined : contactPointKey({ channel: 'whatsapp', waId: normalizePhoneE164(subject.phone) ?? subject.phone }),
  ].filter((key): key is string => key !== undefined);

const textMentions = (text: string, needles: readonly string[]) => {
  const lower = text.toLowerCase();
  return needles.some((needle) => lower.includes(needle));
};

const eraseReceipts = async (client: PoolClient, workspaceId: string, needles: readonly string[], cipher: PayloadCipher | undefined) => {
  const { rows } = await client.query<{ id: string; connection_id: string; dedupe_key: string; payload: Buffer; payload_key_id: string | null }>(
    'SELECT id, connection_id, dedupe_key, payload, payload_key_id FROM cta.inbound_receipt WHERE erased_at IS NULL FOR UPDATE',
  );
  let erased = 0;

  for (const row of rows) {
    if (row.payload_key_id !== null && cipher === undefined) throw new Error('Receipts are encrypted but no payload key is configured; cannot search them');
    const plaintext = row.payload_key_id === null ? row.payload : (cipher as PayloadCipher).decrypt(row.payload, row.payload_key_id, receiptAssociatedData(workspaceId, row.connection_id, row.dedupe_key));
    if (!textMentions(plaintext.toString('utf8'), needles)) continue;

    await client.query(
      `UPDATE cta.inbound_receipt SET payload = ''::bytea, payload_key_id = NULL, payload_sha256 = 'erased', erased_at = now(),
         processing_state = CASE WHEN processing_state = 'pending' THEN 'quarantined' ELSE processing_state END,
         last_error = CASE WHEN processing_state = 'pending' THEN 'erased' ELSE last_error END
       WHERE id = $1`,
      [row.id],
    );
    erased += 1;
  }
  return erased;
};

// Web-form and API enquiries keep the phone as typed ("+91 98765 43210"), so compare its digits.
const contactPhoneMatches = (column: string, parameter: number) =>
  `regexp_replace(coalesce(${column} #>> '{data,contact,phone}', ''), '[^0-9]', '', 'g') LIKE ANY ($${parameter}::text[])`;

const likeAny = (column: string, offset: number, count: number) => `(${Array.from({ length: count }, (_, index) => `lower(${column}) LIKE '%' || $${offset + index} || '%'`).join(' OR ')})`;

export const eraseSubject = (pool: Pool, workspaceId: string, subject: ErasureSubject, cipher: PayloadCipher | undefined): Promise<ErasureCounts> =>
  withTenantTransaction(pool, workspaceId, async (client) => {
    const needles = erasureNeedles(subject);
    const escaped = needles.map((needle) => needle.replace(/[\\%_]/g, (match) => `\\${match}`));
    const keys = consentKeys(subject);
    const phoneDigits = needles.filter((needle) => /^[0-9]+$/.test(needle)).map((needle) => `%${needle}%`);
    const email = subject.email?.trim();
    const leadEmailKey = email === undefined || email === '' ? null : pseudonymousKey(workspaceId, email);
    const count = async (sql: string, parameters: unknown[]) => (await client.query(sql, parameters)).rowCount ?? 0;

    return {
      receipts: await eraseReceipts(client, workspaceId, needles, cipher),
      outboxEvents: await count(
        `UPDATE cta.outbox_event SET envelope = jsonb_set(envelope, '{data}', '{"erased": true}'::jsonb)
         WHERE (${likeAny('envelope::text', 1, escaped.length)} OR ${contactPhoneMatches('envelope', escaped.length + 1)}) AND envelope -> 'data' <> '{"erased": true}'::jsonb`,
        [...escaped, phoneDigits],
      ),
      webhookDeliveries: await count(
        `UPDATE cta.webhook_delivery SET payload = jsonb_build_object('id', event_id, 'type', event_type, 'erased', true),
           state = CASE WHEN state IN ('pending', 'delivering') THEN 'skipped' ELSE state END,
           last_error = CASE WHEN state IN ('pending', 'delivering') THEN 'erased' ELSE last_error END, updated_at = now()
         WHERE ${likeAny('payload::text', 1, escaped.length)} OR ${contactPhoneMatches('payload', escaped.length + 1)}`,
        [...escaped, phoneDigits],
      ),
      emailAttempts: await count(
        `UPDATE cta.delivery_attempt SET recipient = CASE WHEN ${likeAny('recipient', 1, escaped.length)} THEN 'erased:' || left(encode(sha256(convert_to(recipient, 'UTF8')), 'hex'), 16) ELSE recipient END,
           subject = $${escaped.length + 1}, body_text = $${escaped.length + 1}, updated_at = updated_at,
           provider_code = CASE WHEN state IN ('scheduled', 'queued') THEN 'erased' ELSE provider_code END,
           state = CASE WHEN state IN ('scheduled', 'queued') THEN 'cancelled' ELSE state END
         WHERE ${likeAny('recipient', 1, escaped.length)} OR ${likeAny('subject', 1, escaped.length)} OR ${likeAny('body_text', 1, escaped.length)}`,
        [...escaped, ERASED_TEXT],
      ),
      messageAttempts: await count(
        `UPDATE cta.message_attempt SET recipient = CASE WHEN ${likeAny('recipient', 1, escaped.length)} THEN 'erased:' || left(encode(sha256(convert_to(recipient, 'UTF8')), 'hex'), 16) ELSE recipient END,
           body_text = CASE WHEN body_text IS NULL THEN NULL ELSE $${escaped.length + 1} END,
           template = CASE WHEN template IS NULL THEN NULL ELSE jsonb_build_object('name', template -> 'name', 'erased', true) END, updated_at = updated_at,
           provider_code = CASE WHEN state IN ('scheduled', 'queued') THEN 'erased' ELSE provider_code END,
           state = CASE WHEN state IN ('scheduled', 'queued') THEN 'cancelled' ELSE state END
         WHERE ${likeAny('recipient', 1, escaped.length)} OR ${likeAny('coalesce(body_text, \'\')', 1, escaped.length)} OR ${likeAny('coalesce(template::text, \'\')', 1, escaped.length)}`,
        [...escaped, ERASED_TEXT],
      ),
      consentEvidence: await count("UPDATE cta.consent_event SET evidence = '{}'::jsonb WHERE contact_point_key = ANY($1) AND evidence <> '{}'::jsonb", [keys]),
      suppressionEvidence: await count("UPDATE cta.suppression SET evidence = '{}'::jsonb WHERE contact_point_key = ANY($1) AND evidence <> '{}'::jsonb", [keys]),
      emailVerifications: await count('DELETE FROM cta.email_verification WHERE contact_point_key = ANY($1)', [keys]),
      // The decision row stays for counting; nothing that links it back to the person does.
      leadSubmissions:
        leadEmailKey === null
          ? 0
          : await count('UPDATE cta.lead_submission SET email_key = NULL, client_key = NULL, fingerprint = NULL WHERE email_key = $1', [leadEmailKey]),
    };
  });

// The erasure log lives outside the database (next to the backups, not in them), so erasures
// can be applied again after a restore. Identifiers are encrypted with the payload key.
export type ErasureLogEntry = { requestId: string; workspaceId: string; requestedAt: string; keyId: string; subject: string };

export const encodeErasureLogEntry = (workspaceId: string, subject: ErasureSubject, cipher: PayloadCipher, now: Date = new Date()): ErasureLogEntry => {
  const requestId = randomUUID();
  return {
    requestId,
    workspaceId,
    requestedAt: now.toISOString(),
    keyId: cipher.activeKeyId,
    subject: cipher.encrypt(Buffer.from(JSON.stringify(subject)), `erasure:${workspaceId}:${requestId}`).toString('base64'),
  };
};

export const decodeErasureLogEntry = (entry: ErasureLogEntry, cipher: PayloadCipher): ErasureSubject =>
  JSON.parse(cipher.decrypt(Buffer.from(entry.subject, 'base64'), entry.keyId, `erasure:${entry.workspaceId}:${entry.requestId}`).toString('utf8')) as ErasureSubject;

export const appendErasureLog = (path: string, entry: ErasureLogEntry) => appendFile(path, `${JSON.stringify(entry)}\n`, { mode: 0o600 });

export const replayErasureLog = async (pool: Pool, path: string, cipher: PayloadCipher) => {
  const entries = (await readFile(path, 'utf8')).split('\n').filter((line) => line.trim() !== '').map((line) => JSON.parse(line) as ErasureLogEntry);
  const results: { requestId: string; counts: ErasureCounts }[] = [];

  for (const entry of entries) results.push({ requestId: entry.requestId, counts: await eraseSubject(pool, entry.workspaceId, decodeErasureLogEntry(entry, cipher), cipher) });
  return results;
};

// Key rotation: re-encrypt receipts still on an older key (or stored as plaintext) with the
// active key, so the old key can be removed from CTA_PAYLOAD_ENCRYPTION_KEYS afterwards.
export const reencryptReceipts = (pool: Pool, workspaceId: string, cipher: PayloadCipher, batchSize = 500) =>
  withTenantTransaction(pool, workspaceId, async (client) => {
    const { rows } = await client.query<{ id: string; connection_id: string; dedupe_key: string; payload: Buffer; payload_key_id: string | null }>(
      `SELECT id, connection_id, dedupe_key, payload, payload_key_id FROM cta.inbound_receipt
       WHERE erased_at IS NULL AND payload_key_id IS DISTINCT FROM $1 LIMIT $2 FOR UPDATE SKIP LOCKED`,
      [cipher.activeKeyId, batchSize],
    );
    for (const row of rows) {
      const associatedData = receiptAssociatedData(workspaceId, row.connection_id, row.dedupe_key);
      const plaintext = row.payload_key_id === null ? row.payload : cipher.decrypt(row.payload, row.payload_key_id, associatedData);
      await client.query('UPDATE cta.inbound_receipt SET payload = $2, payload_key_id = $3 WHERE id = $1', [row.id, cipher.encrypt(plaintext, associatedData), cipher.activeKeyId]);
    }
    return rows.length;
  });

export const receiptKeyReport = (pool: Pool, workspaceId: string) =>
  withTenantTransaction(pool, workspaceId, async (client) => {
    const { rows } = await client.query<{ key_id: string | null; n: string }>('SELECT payload_key_id AS key_id, count(*) AS n FROM cta.inbound_receipt WHERE erased_at IS NULL GROUP BY 1 ORDER BY 1');
    return Object.fromEntries(rows.map((row) => [row.key_id ?? 'plaintext', Number(row.n)]));
  });

