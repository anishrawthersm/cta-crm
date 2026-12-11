import type { Pool } from 'pg';

import type { EventEnvelope } from '../../contracts/event-envelope.js';
import { withTenantTransaction } from '../../platform/database/tenant-transaction.js';
import { contactPointKey, type ContactPointInput } from './contact-point-key.js';

export const CONSENT_POLICY_VERSION = 'consent-2026-12-06';

const PURPOSES = new Set(['all', 'marketing', 'transactional', 'service']);

const contactPointFrom = (data: Record<string, unknown>): ContactPointInput | undefined => {
  const point = data.contactPoint as { channel?: string; phone?: string | null; waId?: string | null; email?: string | null; userId?: string | null; appId?: string | null; openId?: string | null } | undefined;

  if (point?.channel === 'sms' && typeof point.phone === 'string') return { channel: 'sms', phone: point.phone };
  if (point?.channel === 'whatsapp' && typeof point.waId === 'string') return { channel: 'whatsapp', waId: point.waId };
  if (point?.channel === 'email' && typeof point.email === 'string') return { channel: 'email', email: point.email };
  if (point?.channel === 'telegram' && typeof point.userId === 'string') return { channel: 'telegram', userId: point.userId };
  if (point?.channel === 'wechat' && typeof point.appId === 'string' && typeof point.openId === 'string') return { channel: 'wechat', appId: point.appId, openId: point.openId };

  return undefined;
};

export type RecordConsentResult = 'recorded' | 'duplicate' | 'ignored';

// Idempotent on the event ID, so outbox redelivery never doubles an entry.
export const recordConsentEvent = async (pool: Pool, envelope: EventEnvelope): Promise<RecordConsentResult> => {
  const contactPoint = contactPointFrom(envelope.data);
  const key = contactPoint === undefined ? undefined : contactPointKey(contactPoint);
  const status = envelope.data.status;
  const purpose = typeof envelope.data.purpose === 'string' && PURPOSES.has(envelope.data.purpose) ? envelope.data.purpose : 'all';

  if (envelope.type !== 'comm.consent.changed' || key === undefined || contactPoint === undefined || (status !== 'opted_in' && status !== 'opted_out')) {
    return 'ignored';
  }

  return withTenantTransaction(pool, envelope.tenantid, async (client) => {
    const { rowCount } = await client.query(
      `INSERT INTO cta.consent_event (id, workspace_id, channel, contact_point_key, purpose, status, source_event_type, evidence, occurred_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (id) DO NOTHING`,
      [envelope.id, envelope.tenantid, contactPoint.channel, key, purpose, status, envelope.type, { ...(envelope.data.evidence as object | undefined), original: contactPoint }, envelope.time],
    );

    return rowCount === 1 ? 'recorded' : 'duplicate';
  });
};

export type EligibilityDecision = {
  decision: 'allow' | 'deny';
  reason: string;
  policyVersion: string;
  checkedAt: string;
};

// Spec §7: evaluated at send time. Each purpose bucket ('all' and the requested one) is decided
// by its latest event; an opt-out in either denies, so stricter rules and global opt-out win.
export const checkContactEligibility = (
  pool: Pool,
  workspaceId: string,
  { contactPoint, purpose, now = new Date() }: { contactPoint: ContactPointInput; purpose: 'marketing' | 'transactional' | 'service'; now?: Date },
): Promise<EligibilityDecision> =>
  withTenantTransaction(pool, workspaceId, async (client) => {
    const key = contactPointKey(contactPoint);
    const decide = (decision: 'allow' | 'deny', reason: string): EligibilityDecision => ({
      decision,
      reason,
      policyVersion: CONSENT_POLICY_VERSION,
      checkedAt: now.toISOString(),
    });

    if (key === undefined) {
      return decide('deny', 'Contact point is not a valid address');
    }

    const { rows } = await client.query<{ purpose: string; status: string; occurred_at: Date }>(
      `SELECT DISTINCT ON (purpose) purpose, status, occurred_at FROM cta.consent_event
       WHERE contact_point_key = $1 AND purpose IN ('all', $2) AND occurred_at <= $3
       ORDER BY purpose, occurred_at DESC, recorded_at DESC`,
      [key, purpose, now],
    );
    const optOut = rows.find((row) => row.status === 'opted_out');

    return optOut === undefined
      ? decide('allow', rows.length === 0 ? 'No opt-out on record' : 'Latest consent events allow it')
      : decide('deny', `Opted out (${optOut.purpose}) on ${optOut.occurred_at.toISOString()}`);
  });
