import { randomUUID } from 'node:crypto';

import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';

import type { ProviderSubmission } from '../../contracts/channel-adapter.type.js';
import { createEventEnvelope } from '../../contracts/event-envelope.js';
import { checkContactEligibility } from '../../domain/consent/consent-ledger.js';
import { type CtaSendRules, decideCtaCap, isBlockedSender, isCappedSender, isExternalRecipient, istDayStart, judgeExternalRecipient, nextIstMidnight, readCtaSendRules } from '../../domain/policy/cta-send-rules.js';
import { effectiveEmailCap, findBlockingPause, PAUSE_RECHECK_MS, pauseReason } from '../../domain/policy/operator-controls.js';
import { findEmailVerification, recordEmailVerificationsInTransaction, verificationInputSchema } from '../../domain/policy/email-verification-store.js';
import { findBlockingSuppression } from '../../domain/suppression/suppression-store.js';
import { createUnsubscribeToken } from '../../domain/suppression/unsubscribe-token.js';
import type { PayloadCipher } from '../../platform/crypto/payload-cipher.js';
import { withRoutingTransaction, withTenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Logger } from '../../platform/logging/logger.js';
import { readCurrentSettings } from '../../platform/operator/operator-settings.store.js';
import { insertOutboxEvents } from '../../platform/outbox/outbox-store.js';
import { PREFERENCES_PATH, UNSUBSCRIBE_PATH } from '../../ingress/preference-routes.js';
import type { EmailProvider } from './email-provider.type.js';
import { isEmailSenderAdapterKey } from './email-provider-factory.js';

export const SEND_POLICY_VERSION = 'send-2026-12-17';
export { nextIstMidnight };
// Per-connection daily limit (settings.dailyCap); the shared info@ cap is in cta-send-rules.
export const DEFAULT_DAILY_CAP = 20;
export const MAX_SEND_ATTEMPTS = 5;

const enqueueSchema = z.object({
  logicalSendId: z.string().min(1).max(300),
  connectionId: z.uuid(),
  purpose: z.enum(['transactional', 'service', 'marketing']),
  listId: z.string().regex(/^[A-Za-z0-9._-]{1,64}$/).optional(),
  campaignId: z.string().regex(/^[A-Za-z0-9._:-]{1,100}$/).optional(),
  // Evidence the caller holds (the CRM's ListClean result); stored before the send is queued.
  recipientVerification: verificationInputSchema.omit({ email: true }).optional(),
  to: z.email().max(254),
  subject: z.string().min(1).max(250).refine((value) => !/[\r\n]/.test(value), 'Subject must be one line'),
  text: z.string().min(1).max(100_000),
  scheduledAt: z.iso.datetime({ offset: true }).optional(),
});

export type EnqueueEmailInput = z.input<typeof enqueueSchema>;

export type DeliveryAttemptView = {
  id: string; logicalSendId: string; campaignId: string | null; state: string; providerCode: string | null; providerMessageId: string | null; attempts: number;
  // The last gate decision, including why a send is waiting (for example the daily cap).
  eligibility: { decision: string; reason: string; policyVersion: string; checkedAt: string } | null;
  statusHistory: unknown[];
};

// Queues one send. The logical send ID makes it idempotent: a repeated command returns the first attempt.
export const enqueueEmail = (pool: Pool, workspaceId: string, input: EnqueueEmailInput) =>
  withTenantTransaction(pool, workspaceId, async (client) => {
    const command = enqueueSchema.parse(input);
    if (command.recipientVerification !== undefined) {
      await recordEmailVerificationsInTransaction(client, workspaceId, [{ ...command.recipientVerification, email: command.to }]);
    }
    const { rows } = await client.query<{ id: string; state: string; inserted: boolean }>(
      `INSERT INTO cta.delivery_attempt (workspace_id, logical_send_id, connection_id, purpose, list_id, campaign_id, recipient, subject, body_text, scheduled_at, next_attempt_at, status_history)
       VALUES ($1, $2, $3, $4, $5, $10, $6, $7, $8, coalesce($9::timestamptz, now()), coalesce($9::timestamptz, now()),
               jsonb_build_array(jsonb_build_object('state', 'scheduled', 'at', now())))
       ON CONFLICT (workspace_id, logical_send_id) DO UPDATE SET logical_send_id = EXCLUDED.logical_send_id
       RETURNING id, state, (xmax = 0) AS inserted`,
      [workspaceId, command.logicalSendId, command.connectionId, command.purpose, command.listId ?? null, command.to, command.subject, command.text, command.scheduledAt ?? null, command.campaignId ?? null],
    );
    const row = rows[0] as { id: string; state: string; inserted: boolean };

    return { attemptId: row.id, state: row.state, created: row.inserted };
  });

export const getDeliveryAttempt = (pool: Pool, workspaceId: string, attemptId: string): Promise<DeliveryAttemptView | undefined> =>
  withTenantTransaction(pool, workspaceId, async (client) => {
    const { rows } = await client.query<{ id: string; logical_send_id: string; campaign_id: string | null; state: string; provider_code: string | null; provider_message_id: string | null; attempts: number; eligibility: DeliveryAttemptView['eligibility']; status_history: unknown[] }>(
      'SELECT id, logical_send_id, campaign_id, state, provider_code, provider_message_id, attempts, eligibility, status_history FROM cta.delivery_attempt WHERE id = $1',
      [attemptId],
    );
    const row = rows[0];

    return row === undefined
      ? undefined
      : { id: row.id, logicalSendId: row.logical_send_id, campaignId: row.campaign_id, state: row.state, providerCode: row.provider_code, providerMessageId: row.provider_message_id, attempts: row.attempts, eligibility: row.eligibility, statusHistory: row.status_history };
  });

type AttemptRow = {
  id: string; logical_send_id: string; connection_id: string; purpose: 'transactional' | 'service' | 'marketing'; list_id: string | null; campaign_id: string | null;
  recipient: string; subject: string; body_text: string; attempts: number;
  adapter_key: string; connection_state: string; live_send_enabled: boolean; credential_ref: string | null; settings: Record<string, unknown>;
};

export const transitionAttempt = async (
  client: PoolClient,
  workspaceId: string,
  attempt: { id: string; logical_send_id: string },
  state: string,
  details: { providerCode?: string | null; providerMessageId?: string | null; eligibility?: unknown; nextAttemptAt?: Date; source?: string },
) => {
  await client.query(
    `UPDATE cta.delivery_attempt SET state = $2, provider_code = coalesce($3, provider_code), provider_message_id = coalesce($4, provider_message_id),
       eligibility = coalesce($5, eligibility), next_attempt_at = coalesce($6, next_attempt_at), updated_at = now(),
       status_history = status_history || jsonb_build_array(jsonb_build_object('state', $2::text, 'at', now(), 'code', $3::text, 'source', $7::text))
     WHERE id = $1`,
    [attempt.id, state, details.providerCode ?? null, details.providerMessageId ?? null, details.eligibility ?? null, details.nextAttemptAt ?? null, details.source ?? 'dispatcher'],
  );
  await insertOutboxEvents(client, [
    createEventEnvelope({
      id: randomUUID(),
      source: '/cta/outbound/email',
      type: 'comm.delivery.changed',
      time: new Date().toISOString(),
      subject: `delivery:${attempt.id}`,
      tenantid: workspaceId,
      correlationid: attempt.logical_send_id,
      data: { channel: 'email', direction: 'outbound', attemptId: attempt.id, logicalSendId: attempt.logical_send_id, status: state, providerCode: details.providerCode ?? null, providerMessageId: details.providerMessageId ?? null },
    }),
  ]);
};

export type DispatchDecision =
  | { kind: 'send'; external: boolean }
  | { kind: 'block'; state: 'cancelled' | 'suppressed'; reason: string }
  | { kind: 'defer'; until: Date; reason: string };

export type DispatchOptions = {
  pool: Pool;
  workspaceId: string;
  providerFor: (attempt: { adapterKey: string; credentialRef: string | null; settings: Record<string, unknown> }) => EmailProvider;
  logger: Logger;
  environment?: Record<string, string | undefined>;
  cipher?: PayloadCipher | undefined;
  publicBaseUrl?: string | undefined;
  now?: () => Date;
  batchSize?: number;
};

const retryDelayMs = (attempts: number, retryAfterSeconds: number | undefined) =>
  Math.max((retryAfterSeconds ?? 0) * 1000, Math.min(2 ** attempts * 30_000, 3_600_000)) + Math.floor(Math.random() * 5_000);

const COUNTED_STATES = "state NOT IN ('scheduled', 'queued', 'suppressed', 'cancelled', 'definitively_rejected')";

// External mail from the capped senders (info@) dispatched since midnight India time.
export const countCappedExternalToday = async (client: PoolClient, rules: CtaSendRules, now: Date, excludeAttemptId: string | null = null) => {
  const { rows } = await client.query<{ sent: string }>(
    `SELECT count(*) AS sent FROM cta.delivery_attempt
     WHERE external AND lower(from_address) = ANY($1) AND dispatched_at >= $2 AND id IS DISTINCT FROM $3 AND ${COUNTED_STATES}`,
    [rules.cappedSenders, istDayStart(now), excludeAttemptId],
  );
  return Number(rows[0]?.sent ?? 0);
};

// Spec §5.2: every gate is checked immediately before dispatch and its result recorded with
// the policy version. Global and per-sender switches are off by default (INSTRUCTIONS §5).
export const decideDispatch = async (
  pool: Pool,
  client: PoolClient,
  workspaceId: string,
  attempt: AttemptRow,
  { environment, provider, now, unsubscribeReady }: { environment: Record<string, string | undefined>; provider: EmailProvider | undefined; now: Date; unsubscribeReady: boolean },
): Promise<DispatchDecision> => {
  const block = (reason: string, state: 'cancelled' | 'suppressed' = 'cancelled'): DispatchDecision => ({ kind: 'block', state, reason });
  const testDomains = (environment.CTA_OUTBOUND_TEST_RECIPIENT_DOMAINS ?? '').split(',').map((domain) => domain.trim().toLowerCase()).filter(Boolean);
  const recipientDomain = attempt.recipient.split('@')[1]?.toLowerCase() ?? '';
  const operator = (await readCurrentSettings(client)).settings;
  const environmentRules = readCtaSendRules(environment);
  const rules = { ...environmentRules, dailyExternalCap: effectiveEmailCap(environmentRules.dailyExternalCap, operator) };
  const fromAddress = typeof attempt.settings.fromAddress === 'string' ? attempt.settings.fromAddress : '';
  const external = isExternalRecipient(attempt.recipient, rules);

  // An owner's pause (R-7-4) holds the send before any other gate can cancel it; it waits, never drops.
  const pause = findBlockingPause(operator, { channel: 'email', fromAddress, connectionId: attempt.connection_id, campaignId: attempt.campaign_id });
  if (pause !== undefined) return { kind: 'defer', until: new Date(now.getTime() + PAUSE_RECHECK_MS), reason: pauseReason(pause) };

  if (environment.CTA_OUTBOUND_EMAIL_ENABLED !== 'true') return block('outbound_disabled');
  if (!isEmailSenderAdapterKey(attempt.adapter_key)) return block('not_an_email_sender');
  if (!attempt.live_send_enabled) return block('sender_disabled');
  if (attempt.connection_state !== 'connected') return block(`sender_${attempt.connection_state}`);
  if (provider === undefined) return block('sender_misconfigured');
  if (isBlockedSender(fromAddress, rules)) return block('sender_not_allowed');
  if (testDomains.length > 0 && !testDomains.includes(recipientDomain)) return block('not_a_test_recipient');
  if (attempt.purpose === 'marketing' && provider.kind !== 'esp') return block('marketing_requires_esp');
  if (attempt.purpose === 'marketing' && !unsubscribeReady) return block('unsubscribe_not_configured');

  const suppression = await findBlockingSuppression(client, attempt.recipient, { purpose: attempt.purpose, listId: attempt.list_id ?? undefined });
  if (suppression !== undefined) return block(`suppressed_${suppression.reason}`, 'suppressed');

  const eligibility = await checkContactEligibility(pool, workspaceId, { contactPoint: { channel: 'email', email: attempt.recipient }, purpose: attempt.purpose, now });
  if (eligibility.decision === 'deny') return block('consent_denied', 'suppressed');

  if (external) {
    const refusal = judgeExternalRecipient(await findEmailVerification(client, attempt.recipient));
    if (refusal !== undefined) return block(refusal);
  }

  const dayStart = istDayStart(now);
  const dailyCap = Number(attempt.settings.dailyCap ?? DEFAULT_DAILY_CAP);
  const { rows } = await client.query<{ sent: string }>(
    `SELECT count(*) AS sent FROM cta.delivery_attempt WHERE connection_id = $1 AND dispatched_at >= $2 AND id <> $3 AND ${COUNTED_STATES}`,
    [attempt.connection_id, dayStart, attempt.id],
  );
  if (Number(rows[0]?.sent ?? 0) >= dailyCap) return { kind: 'defer', until: nextIstMidnight(now), reason: 'daily_cap_reached' };

  if (external && isCappedSender(fromAddress, rules)) {
    // Serialises the count and the claim, so two workers cannot both take the last place.
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('cta-email-cap:' || $1, 0))", [workspaceId]);
    const cap = decideCtaCap(await countCappedExternalToday(client, rules, now, attempt.id), rules, now);
    if (cap.kind === 'defer') return cap;
  }

  return { kind: 'send', external };
};

// Marketing mail carries RFC 8058 headers and a plain footer link to the preference page.
const buildUnsubscribeParts = (attempt: AttemptRow, workspaceId: string, cipher: PayloadCipher | undefined, publicBaseUrl: string | undefined): { headers: Record<string, string>; footer: string } => {
  if (attempt.purpose !== 'marketing' || cipher === undefined || publicBaseUrl === undefined) {
    return { headers: {}, footer: '' };
  }
  const token = createUnsubscribeToken(cipher, { workspaceId, email: attempt.recipient, listId: attempt.list_id ?? undefined });
  const preferencesUrl = `${publicBaseUrl}${PREFERENCES_PATH}?t=${token}`;

  // The ESP must DKIM-sign both headers (configured on the sending domain).
  return {
    headers: {
      'List-Unsubscribe': `<${publicBaseUrl}${UNSUBSCRIBE_PATH}?t=${token}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      'X-CTA-Preferences': preferencesUrl,
    },
    footer: `\n\n--\nTo stop these emails or choose what you get: ${preferencesUrl}`,
  };
};

const stateForSubmission = (submission: ProviderSubmission, attempts: number, now: Date) => {
  switch (submission.outcome) {
    case 'provider_accepted':
      return { state: 'provider_accepted', providerMessageId: submission.providerMessageId, providerCode: null };
    case 'definitively_rejected':
      return { state: 'definitively_rejected', providerCode: submission.providerCode };
    case 'acceptance_unknown':
      // Never retried automatically: the provider may have sent it (spec §5.2).
      return { state: 'needs_reconciliation', providerCode: submission.providerCode ?? 'unknown' };
    case 'retryable':
      return attempts >= MAX_SEND_ATTEMPTS
        ? { state: 'failed', providerCode: submission.providerCode }
        : { state: 'queued', providerCode: submission.providerCode, nextAttemptAt: new Date(now.getTime() + retryDelayMs(attempts, submission.retryAfterSeconds)) };
  }
};

export type DispatchResult = { sent: number; blocked: number; deferred: number; failed: number; unknown: number };

export const dispatchDueEmails = async ({
  pool, workspaceId, providerFor, logger, environment = process.env, cipher, publicBaseUrl, now = () => new Date(), batchSize = 20,
}: DispatchOptions): Promise<DispatchResult> => {
  const result: DispatchResult = { sent: 0, blocked: 0, deferred: 0, failed: 0, unknown: 0 };
  const unsubscribeReady = cipher !== undefined && publicBaseUrl !== undefined;

  for (let index = 0; index < batchSize; index += 1) {
    // Claim one attempt: gates and the move to 'dispatching' commit before the provider call.
    const claimed = await withTenantTransaction(pool, workspaceId, async (client) => {
      const { rows } = await client.query<AttemptRow>(
        `SELECT d.id, d.logical_send_id, d.connection_id, d.purpose, d.list_id, d.campaign_id, d.recipient, d.subject, d.body_text, d.attempts,
                c.adapter_key, c.state AS connection_state, c.live_send_enabled, c.credential_ref, c.settings
         FROM cta.delivery_attempt d JOIN cta.channel_connection c ON c.workspace_id = d.workspace_id AND c.id = d.connection_id
         -- greatest(): Postgres keeps microseconds, JS only milliseconds, so a row queued this instant still counts as due.
         WHERE d.state IN ('scheduled', 'queued') AND d.next_attempt_at <= greatest($1::timestamptz, now())
         ORDER BY d.next_attempt_at LIMIT 1 FOR UPDATE OF d SKIP LOCKED`,
        [now()],
      );
      const attempt = rows[0];
      if (attempt === undefined) return undefined;

      let provider: EmailProvider | undefined;
      try {
        provider = providerFor({ adapterKey: attempt.adapter_key, credentialRef: attempt.credential_ref, settings: attempt.settings });
      } catch (error) {
        logger.warn('Email sender could not be built', { workspaceId, connectionId: attempt.connection_id, error: error instanceof Error ? error.message : String(error) });
      }
      const decision = await decideDispatch(pool, client, workspaceId, attempt, { environment, provider, now: now(), unsubscribeReady });
      const eligibility = { decision: decision.kind === 'send' ? 'allow' : 'deny', reason: decision.kind === 'send' ? 'all_gates_passed' : decision.reason, policyVersion: SEND_POLICY_VERSION, checkedAt: now().toISOString() };

      if (decision.kind === 'block') {
        await transitionAttempt(client, workspaceId, attempt, decision.state, { providerCode: decision.reason, eligibility });
        result.blocked += 1;
        return { attempt, provider: undefined };
      }
      if (decision.kind === 'defer') {
        await client.query('UPDATE cta.delivery_attempt SET next_attempt_at = $2, eligibility = $3, updated_at = updated_at WHERE id = $1', [attempt.id, decision.until, eligibility]);
        result.deferred += 1;
        return { attempt, provider: undefined };
      }
      await client.query(
        'UPDATE cta.delivery_attempt SET attempts = attempts + 1, from_address = $2, external = $3, dispatched_at = $4 WHERE id = $1',
        [attempt.id, typeof attempt.settings.fromAddress === 'string' ? attempt.settings.fromAddress.toLowerCase() : null, decision.external, now()],
      );
      await transitionAttempt(client, workspaceId, attempt, 'dispatching', { eligibility });
      return { attempt: { ...attempt, attempts: attempt.attempts + 1 }, provider };
    });

    if (claimed === undefined) break;
    if (claimed.provider === undefined) continue;

    const { attempt, provider } = claimed;
    const fromAddress = attempt.settings.fromAddress;
    const unsubscribe = buildUnsubscribeParts(attempt, workspaceId, cipher, publicBaseUrl);
    const submission: ProviderSubmission = typeof fromAddress !== 'string'
      ? { outcome: 'definitively_rejected', providerCode: 'sender_from_address_missing' }
      : await provider.send({
          logicalSendId: attempt.logical_send_id,
          from: { address: fromAddress, ...(typeof attempt.settings.fromName === 'string' ? { name: attempt.settings.fromName } : {}) },
          to: attempt.recipient,
          ...(typeof attempt.settings.replyTo === 'string' ? { replyTo: attempt.settings.replyTo } : {}),
          subject: attempt.subject,
          text: `${attempt.body_text}${unsubscribe.footer}`,
          headers: unsubscribe.headers,
        });
    const next = stateForSubmission(submission, attempt.attempts, now());

    await withTenantTransaction(pool, workspaceId, (client) => transitionAttempt(client, workspaceId, attempt, next.state, next));
    logger.info('Email dispatch finished', { workspaceId, attemptId: attempt.id, state: next.state, providerCode: next.providerCode ?? null });

    if (next.state === 'provider_accepted') result.sent += 1;
    else if (next.state === 'needs_reconciliation') result.unknown += 1;
    else if (next.state !== 'queued') result.failed += 1;
  }

  return result;
};

// A crash between claim and provider response leaves 'dispatching'; the outcome is unknown, so an operator decides.
export const flagStaleDispatches = (pool: Pool, workspaceId: string, olderThanMinutes = 10) =>
  withTenantTransaction(pool, workspaceId, async (client) => {
    const { rows } = await client.query<{ id: string; logical_send_id: string }>(
      `SELECT id, logical_send_id FROM cta.delivery_attempt WHERE state = 'dispatching' AND updated_at < now() - make_interval(mins => $1) FOR UPDATE SKIP LOCKED`,
      [olderThanMinutes],
    );
    for (const row of rows) {
      await transitionAttempt(client, workspaceId, row, 'needs_reconciliation', { providerCode: 'dispatch_interrupted', source: 'stale_sweep' });
    }
    return rows.length;
  });

export const listWorkspacesWithDueSends = (pool: Pool): Promise<string[]> =>
  withRoutingTransaction(pool, async (client) => {
    const { rows } = await client.query<{ workspace_id: string }>('SELECT workspace_id FROM cta.list_workspaces_with_due_sends()');
    return rows.map((row) => row.workspace_id);
  });
