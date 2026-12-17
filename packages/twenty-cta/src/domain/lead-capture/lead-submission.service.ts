import { randomUUID } from 'node:crypto';

import type { Pool, PoolClient } from 'pg';

import { createEventEnvelope } from '../../contracts/event-envelope.js';
import { withTenantTransaction } from '../../platform/database/tenant-transaction.js';
import { insertOutboxEvents } from '../../platform/outbox/outbox-store.js';
import {
  decideRateLimit,
  leadFingerprint,
  pseudonymousKey,
  type LeadChannel,
  type LeadRateLimits,
  type LeadRefusalCode,
  type LeadSubmission,
} from './web-enquiry.js';

// Same window the CRM app uses to mark resent enquiries as duplicates.
export const LEAD_DUPLICATE_WINDOW_DAYS = 7;

export type LeadDecision =
  | { outcome: 'accepted'; code: 'ACCEPTED'; submissionId: string }
  | { outcome: 'duplicate'; code: 'DUPLICATE'; submissionId: string }
  | { outcome: 'refused'; code: LeadRefusalCode; retryAfterSeconds?: number };

const insertDecision = (
  client: PoolClient,
  row: { id: string; workspaceId: string; channel: LeadChannel; outcome: string; reasonCode: string; fingerprint?: string | null; clientKey: string | null; emailKey?: string | null; duplicateOf?: string | null; now: Date },
) =>
  client.query(
    `INSERT INTO cta.lead_submission (id, workspace_id, channel, outcome, reason_code, fingerprint, client_key, email_key, duplicate_of, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [row.id, row.workspaceId, row.channel, row.outcome, row.reasonCode, row.fingerprint ?? null, row.clientKey, row.emailKey ?? null, row.duplicateOf ?? null, row.now],
  );

// Refusals found before the body is trusted (spam, bad origin, unreadable) still count toward
// the sender's address limit.
export const recordLeadRefusal = (
  pool: Pool,
  workspaceId: string,
  { channel, code, clientAddress, now = new Date() }: { channel: LeadChannel; code: LeadRefusalCode; clientAddress: string | undefined; now?: Date },
): Promise<void> =>
  withTenantTransaction(pool, workspaceId, async (client) => {
    await insertDecision(client, { id: randomUUID(), workspaceId, channel, outcome: 'refused', reasonCode: code, clientKey: clientAddress === undefined ? null : pseudonymousKey(workspaceId, clientAddress), now });
  });

export const submitLead = (
  pool: Pool,
  workspaceId: string,
  { submission, clientAddress, limits, now = new Date() }: { submission: LeadSubmission; clientAddress: string | undefined; limits: LeadRateLimits; now?: Date },
): Promise<LeadDecision> =>
  withTenantTransaction(pool, workspaceId, async (client) => {
    const fingerprint = leadFingerprint(submission);
    const emailKey = pseudonymousKey(workspaceId, submission.email);
    // Partner systems post from shifting servers; only the website path is limited per address.
    const clientKey = submission.channel === 'website' && clientAddress !== undefined ? pseudonymousKey(workspaceId, clientAddress) : null;
    const base = { workspaceId, channel: submission.channel, fingerprint, clientKey, emailKey, now };

    // Serialises concurrent repeats of one post and concurrent posts from one address.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1)), pg_advisory_xact_lock(hashtext($2))', [`lead:${workspaceId}:${fingerprint}`, `lead-email:${emailKey}`]);

    const original = await client.query<{ id: string }>(
      `SELECT id FROM cta.lead_submission WHERE fingerprint = $1 AND outcome = 'accepted' AND created_at > $2::timestamptz - make_interval(days => $3)
       ORDER BY created_at LIMIT 1`,
      [fingerprint, now, LEAD_DUPLICATE_WINDOW_DAYS],
    );
    if (original.rows[0] !== undefined) {
      await insertDecision(client, { ...base, id: randomUUID(), outcome: 'duplicate', reasonCode: 'DUPLICATE', duplicateOf: original.rows[0].id });
      return { outcome: 'duplicate', code: 'DUPLICATE', submissionId: original.rows[0].id };
    }

    const { rows } = await client.query<{ ip_last_hour: string; email_last_day: string }>(
      `SELECT count(*) FILTER (WHERE client_key = $1 AND created_at > $3::timestamptz - interval '1 hour') AS ip_last_hour,
              count(*) FILTER (WHERE email_key = $2 AND created_at > $3::timestamptz - interval '1 day') AS email_last_day
       FROM cta.lead_submission WHERE (client_key = $1 OR email_key = $2) AND created_at > $3::timestamptz - interval '1 day'`,
      [clientKey, emailKey, now],
    );
    const limited = decideRateLimit(
      { ipLastHour: clientKey === null ? null : Number(rows[0]?.ip_last_hour ?? 0), emailLastDay: Number(rows[0]?.email_last_day ?? 0) },
      limits,
    );
    if (limited !== undefined) {
      await insertDecision(client, { ...base, id: randomUUID(), outcome: 'refused', reasonCode: limited.code });
      return { outcome: 'refused', code: limited.code, retryAfterSeconds: limited.retryAfterSeconds };
    }

    const submissionId = randomUUID();
    await insertDecision(client, { ...base, id: submissionId, outcome: 'accepted', reasonCode: 'ACCEPTED' });

    const source = `/cta/lead-capture/${submission.channel}`;
    const time = now.toISOString();
    const events = [
      createEventEnvelope({
        id: submissionId,
        source,
        type: 'crm.lead.captured',
        time,
        tenantid: workspaceId,
        correlationid: `lead:${submissionId}`,
        data: {
          channel: submission.channel,
          submissionId,
          receivedAt: time,
          contact: { name: submission.name, company: submission.company, email: submission.email, phone: submission.phone, country: submission.country },
          enquiry: { product: submission.product, quantity: submission.quantity, message: submission.message },
          externalId: submission.externalId,
          attribution: submission.attribution,
          consent: submission.consent,
        },
      }),
    ];
    // Ticking the box opts in to marketing mail; leaving it empty is not an opt-out.
    if (submission.consent.given) {
      events.push(
        createEventEnvelope({
          id: randomUUID(),
          source,
          type: 'comm.consent.changed',
          time,
          tenantid: workspaceId,
          correlationid: `lead:${submissionId}`,
          causationid: submissionId,
          data: {
            contactPoint: { channel: 'email', email: submission.email },
            purpose: 'marketing',
            status: 'opted_in',
            evidence: { capturedBy: submission.channel, submissionId, consentTextVersion: submission.consent.textVersion, pageUrl: submission.attribution.pageUrl },
          },
        }),
      );
    }
    await insertOutboxEvents(client, events);

    return { outcome: 'accepted', code: 'ACCEPTED', submissionId };
  });
