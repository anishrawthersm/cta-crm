import { randomUUID } from 'node:crypto';

import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';

import type { ProviderSubmission } from '../../contracts/channel-adapter.type.js';
import { createEventEnvelope } from '../../contracts/event-envelope.js';
import { checkContactEligibility } from '../../domain/consent/consent-ledger.js';
import { normalizePhoneE164 } from '../../domain/consent/contact-point-key.js';
import { withRoutingTransaction, withTenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Logger } from '../../platform/logging/logger.js';
import { findBlockingPause, PAUSE_RECHECK_MS, pauseReason } from '../../domain/policy/operator-controls.js';
import { readCurrentSettings } from '../../platform/operator/operator-settings.store.js';
import { insertOutboxEvents } from '../../platform/outbox/outbox-store.js';
import { DEFAULT_DAILY_CAP, MAX_SEND_ATTEMPTS, nextIstMidnight } from '../email/email-dispatch.service.js';
import { isMessagingSenderAdapterKey, MESSAGING_SENDER_CHANNELS } from './messaging-provider-factory.js';
import type { MessagingProvider } from './messaging-provider.type.js';

export const MESSAGING_POLICY_VERSION = 'messaging-2026-12-11';
const IST_OFFSET_MS = 330 * 60_000;
// TRAI: promotional messages to Indian numbers only between 10:00 and 21:00 IST.
const PROMOTIONAL_WINDOW_IST = { startHour: 10, endHour: 21 };

const enqueueSchema = z
  .object({
    logicalSendId: z.string().min(1).max(300),
    connectionId: z.uuid(),
    channel: z.enum(['whatsapp', 'sms']),
    purpose: z.enum(['transactional', 'service', 'marketing']),
    to: z.string().min(8).max(20),
    text: z.string().min(1).max(4096).optional(),
    template: z.object({ name: z.string().regex(/^[a-z0-9_]{1,512}$/), language: z.string().regex(/^[a-z]{2,3}(_[A-Z]{2})?$/), parameters: z.array(z.string().max(1024)).max(20).default([]) }).optional(),
    dltTemplateId: z.string().regex(/^\d{10,25}$/).optional(),
    serviceWindowUntil: z.iso.datetime({ offset: true }).optional(),
    scheduledAt: z.iso.datetime({ offset: true }).optional(),
  })
  .refine((value) => value.text !== undefined || value.template !== undefined, 'A message needs text or a template')
  .refine((value) => value.channel === 'whatsapp' || value.template === undefined, 'Templates are for WhatsApp; SMS sends text');

export type EnqueueMessageInput = z.input<typeof enqueueSchema>;

export const enqueueMessage = (pool: Pool, workspaceId: string, input: EnqueueMessageInput) =>
  withTenantTransaction(pool, workspaceId, async (client) => {
    const command = enqueueSchema.parse(input);
    const recipient = normalizePhoneE164(command.to);
    if (recipient === undefined) throw new Error('Recipient is not a valid phone number');

    const { rows } = await client.query<{ id: string; state: string; inserted: boolean }>(
      `INSERT INTO cta.message_attempt (workspace_id, logical_send_id, connection_id, channel, purpose, recipient, body_text, template, dlt_template_id, service_window_until, scheduled_at, next_attempt_at, status_history)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, coalesce($11::timestamptz, now()), coalesce($11::timestamptz, now()),
               jsonb_build_array(jsonb_build_object('state', 'scheduled', 'at', now())))
       ON CONFLICT (workspace_id, logical_send_id) DO UPDATE SET logical_send_id = EXCLUDED.logical_send_id
       RETURNING id, state, (xmax = 0) AS inserted`,
      [workspaceId, command.logicalSendId, command.connectionId, command.channel, command.purpose, recipient, command.text ?? null, command.template ?? null, command.dltTemplateId ?? null, command.serviceWindowUntil ?? null, command.scheduledAt ?? null],
    );
    const row = rows[0] as { id: string; state: string; inserted: boolean };

    return { attemptId: row.id, state: row.state, created: row.inserted };
  });

export type MessageAttemptView = { id: string; logicalSendId: string; channel: string; state: string; providerCode: string | null; providerMessageId: string | null; attempts: number; statusHistory: unknown[] };

export const getMessageAttempt = (pool: Pool, workspaceId: string, attemptId: string): Promise<MessageAttemptView | undefined> =>
  withTenantTransaction(pool, workspaceId, async (client) => {
    const { rows } = await client.query<{ id: string; logical_send_id: string; channel: string; state: string; provider_code: string | null; provider_message_id: string | null; attempts: number; status_history: unknown[] }>(
      'SELECT id, logical_send_id, channel, state, provider_code, provider_message_id, attempts, status_history FROM cta.message_attempt WHERE id = $1',
      [attemptId],
    );
    const row = rows[0];

    return row === undefined
      ? undefined
      : { id: row.id, logicalSendId: row.logical_send_id, channel: row.channel, state: row.state, providerCode: row.provider_code, providerMessageId: row.provider_message_id, attempts: row.attempts, statusHistory: row.status_history };
  });

type AttemptRow = {
  id: string; logical_send_id: string; connection_id: string; channel: 'whatsapp' | 'sms'; purpose: 'transactional' | 'service' | 'marketing';
  recipient: string; body_text: string | null; template: { name: string; language: string; parameters: string[] } | null; dlt_template_id: string | null;
  service_window_until: Date | null; attempts: number;
  adapter_key: string; connection_state: string; live_send_enabled: boolean; credential_ref: string | null; settings: Record<string, unknown>;
};

const transitionMessage = async (
  client: PoolClient,
  workspaceId: string,
  attempt: { id: string; logical_send_id: string; channel: string },
  state: string,
  details: { providerCode?: string | null; providerMessageId?: string | null; eligibility?: unknown; nextAttemptAt?: Date; source?: string },
) => {
  await client.query(
    `UPDATE cta.message_attempt SET state = $2, provider_code = coalesce($3, provider_code), provider_message_id = coalesce($4, provider_message_id),
       eligibility = coalesce($5, eligibility), next_attempt_at = coalesce($6, next_attempt_at), updated_at = now(),
       status_history = status_history || jsonb_build_array(jsonb_build_object('state', $2::text, 'at', now(), 'code', $3::text, 'source', $7::text))
     WHERE id = $1`,
    [attempt.id, state, details.providerCode ?? null, details.providerMessageId ?? null, details.eligibility ?? null, details.nextAttemptAt ?? null, details.source ?? 'dispatcher'],
  );
  await insertOutboxEvents(client, [
    createEventEnvelope({
      id: randomUUID(),
      source: `/cta/outbound/${attempt.channel}`,
      type: 'comm.delivery.changed',
      time: new Date().toISOString(),
      subject: `message:${attempt.id}`,
      tenantid: workspaceId,
      correlationid: attempt.logical_send_id,
      data: { channel: attempt.channel, direction: 'outbound', attemptId: attempt.id, logicalSendId: attempt.logical_send_id, status: state, providerCode: details.providerCode ?? null, providerMessageId: details.providerMessageId ?? null },
    }),
  ]);
};

// Next 10:00 IST if outside 10:00–21:00 IST, otherwise undefined.
export const nextPromotionalWindow = (now: Date): Date | undefined => {
  const local = new Date(now.getTime() + IST_OFFSET_MS);
  const hour = local.getUTCHours();
  if (hour >= PROMOTIONAL_WINDOW_IST.startHour && hour < PROMOTIONAL_WINDOW_IST.endHour) return undefined;
  const dayOffset = hour >= PROMOTIONAL_WINDOW_IST.endHour ? 1 : 0;

  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + dayOffset, PROMOTIONAL_WINDOW_IST.startHour) - IST_OFFSET_MS);
};

export type MessageDispatchDecision = { kind: 'send' } | { kind: 'block'; state: 'cancelled' | 'suppressed'; reason: string } | { kind: 'defer'; until: Date; reason: string };

// Same order as email (spec §5.2): switches, sender, fence, channel rules, consent, timing, cap.
export const decideMessageDispatch = async (
  pool: Pool,
  client: PoolClient,
  workspaceId: string,
  attempt: AttemptRow,
  { environment, provider, now }: { environment: Record<string, string | undefined>; provider: MessagingProvider | undefined; now: Date },
): Promise<MessageDispatchDecision> => {
  const block = (reason: string, state: 'cancelled' | 'suppressed' = 'cancelled'): MessageDispatchDecision => ({ kind: 'block', state, reason });
  const testPhones = (environment.CTA_OUTBOUND_TEST_RECIPIENT_PHONES ?? '').split(',').map((phone) => normalizePhoneE164(phone.trim())).filter((phone): phone is string => phone !== undefined);
  const indian = attempt.recipient.startsWith('+91');

  const fromAddress = typeof attempt.settings.fromAddress === 'string' ? attempt.settings.fromAddress : undefined;
  const pause = findBlockingPause((await readCurrentSettings(client)).settings, { channel: attempt.channel, fromAddress, connectionId: attempt.connection_id });
  if (pause !== undefined) return { kind: 'defer', until: new Date(now.getTime() + PAUSE_RECHECK_MS), reason: pauseReason(pause) };

  if (environment.CTA_OUTBOUND_MESSAGING_ENABLED !== 'true') return block('outbound_disabled');
  if (!isMessagingSenderAdapterKey(attempt.adapter_key) || MESSAGING_SENDER_CHANNELS[attempt.adapter_key] !== attempt.channel) return block('not_a_sender_for_this_channel');
  if (!attempt.live_send_enabled) return block('sender_disabled');
  if (attempt.connection_state !== 'connected') return block(`sender_${attempt.connection_state}`);
  if (provider === undefined) return block('sender_misconfigured');
  if (testPhones.length > 0 && !testPhones.includes(attempt.recipient)) return block('not_a_test_recipient');

  if (attempt.channel === 'whatsapp' && attempt.template === null) {
    // Meta: free-form messages only inside the 24-hour customer service window.
    if (attempt.purpose === 'marketing') return block('marketing_requires_template');
    if (attempt.service_window_until === null || attempt.service_window_until.getTime() <= now.getTime()) return block('outside_service_window');
  }
  if (attempt.channel === 'sms' && indian && attempt.dlt_template_id === null) return block('dlt_template_required');

  const eligibility = await checkContactEligibility(pool, workspaceId, {
    contactPoint: attempt.channel === 'sms' ? { channel: 'sms', phone: attempt.recipient } : { channel: 'whatsapp', waId: attempt.recipient },
    purpose: attempt.purpose,
    now,
  });
  if (eligibility.decision === 'deny') return block('consent_denied', 'suppressed');

  if (attempt.purpose === 'marketing' && indian) {
    const until = nextPromotionalWindow(now);
    if (until !== undefined) return { kind: 'defer', until, reason: 'outside_promotional_hours' };
  }

  const dailyCap = Number(attempt.settings.dailyCap ?? DEFAULT_DAILY_CAP);
  const dayStart = new Date(nextIstMidnight(now).getTime() - 86_400_000);
  const { rows } = await client.query<{ sent: string }>(
    `SELECT count(*) AS sent FROM cta.message_attempt
     WHERE connection_id = $1 AND updated_at >= $2 AND id <> $3
       AND state NOT IN ('scheduled', 'queued', 'suppressed', 'cancelled', 'definitively_rejected')`,
    [attempt.connection_id, dayStart, attempt.id],
  );
  if (Number(rows[0]?.sent ?? 0) >= dailyCap) return { kind: 'defer', until: nextIstMidnight(now), reason: 'daily_cap_reached' };

  return { kind: 'send' };
};

const retryDelayMs = (attempts: number, retryAfterSeconds: number | undefined) =>
  Math.max((retryAfterSeconds ?? 0) * 1000, Math.min(2 ** attempts * 30_000, 3_600_000)) + Math.floor(Math.random() * 5_000);

const stateForSubmission = (submission: ProviderSubmission, attempts: number, now: Date) => {
  switch (submission.outcome) {
    case 'provider_accepted':
      return { state: 'provider_accepted', providerMessageId: submission.providerMessageId, providerCode: null };
    case 'definitively_rejected':
      return { state: 'definitively_rejected', providerCode: submission.providerCode };
    case 'acceptance_unknown':
      return { state: 'needs_reconciliation', providerCode: submission.providerCode ?? 'unknown' };
    case 'retryable':
      return attempts >= MAX_SEND_ATTEMPTS
        ? { state: 'failed', providerCode: submission.providerCode }
        : { state: 'queued', providerCode: submission.providerCode, nextAttemptAt: new Date(now.getTime() + retryDelayMs(attempts, submission.retryAfterSeconds)) };
  }
};

export type MessageDispatchOptions = {
  pool: Pool;
  workspaceId: string;
  providerFor: (connection: { adapterKey: string; credentialRef: string | null; settings: Record<string, unknown> }) => MessagingProvider;
  logger: Logger;
  environment?: Record<string, string | undefined>;
  now?: () => Date;
  batchSize?: number;
};

export type MessageDispatchResult = { sent: number; blocked: number; deferred: number; failed: number; unknown: number };

export const dispatchDueMessages = async ({ pool, workspaceId, providerFor, logger, environment = process.env, now = () => new Date(), batchSize = 20 }: MessageDispatchOptions): Promise<MessageDispatchResult> => {
  const result: MessageDispatchResult = { sent: 0, blocked: 0, deferred: 0, failed: 0, unknown: 0 };

  for (let index = 0; index < batchSize; index += 1) {
    const claimed = await withTenantTransaction(pool, workspaceId, async (client) => {
      const { rows } = await client.query<AttemptRow>(
        `SELECT m.id, m.logical_send_id, m.connection_id, m.channel, m.purpose, m.recipient, m.body_text, m.template, m.dlt_template_id, m.service_window_until, m.attempts,
                c.adapter_key, c.state AS connection_state, c.live_send_enabled, c.credential_ref, c.settings
         FROM cta.message_attempt m JOIN cta.channel_connection c ON c.workspace_id = m.workspace_id AND c.id = m.connection_id
         WHERE m.state IN ('scheduled', 'queued') AND m.next_attempt_at <= greatest($1::timestamptz, now())
         ORDER BY m.next_attempt_at LIMIT 1 FOR UPDATE OF m SKIP LOCKED`,
        [now()],
      );
      const attempt = rows[0];
      if (attempt === undefined) return undefined;

      let provider: MessagingProvider | undefined;
      try {
        provider = providerFor({ adapterKey: attempt.adapter_key, credentialRef: attempt.credential_ref, settings: attempt.settings });
      } catch (error) {
        logger.warn('Messaging sender could not be built', { workspaceId, connectionId: attempt.connection_id, error: error instanceof Error ? error.message : String(error) });
      }
      const decision = await decideMessageDispatch(pool, client, workspaceId, attempt, { environment, provider, now: now() });
      const eligibility = { decision: decision.kind === 'send' ? 'allow' : 'deny', reason: decision.kind === 'send' ? 'all_gates_passed' : decision.reason, policyVersion: MESSAGING_POLICY_VERSION, checkedAt: now().toISOString() };

      if (decision.kind === 'block') {
        await transitionMessage(client, workspaceId, attempt, decision.state, { providerCode: decision.reason, eligibility });
        result.blocked += 1;
        return { attempt, provider: undefined };
      }
      if (decision.kind === 'defer') {
        await client.query('UPDATE cta.message_attempt SET next_attempt_at = $2, eligibility = $3, updated_at = updated_at WHERE id = $1', [attempt.id, decision.until, eligibility]);
        result.deferred += 1;
        return { attempt, provider: undefined };
      }
      await client.query('UPDATE cta.message_attempt SET attempts = attempts + 1 WHERE id = $1', [attempt.id]);
      await transitionMessage(client, workspaceId, attempt, 'dispatching', { eligibility });
      return { attempt: { ...attempt, attempts: attempt.attempts + 1 }, provider };
    });

    if (claimed === undefined) break;
    if (claimed.provider === undefined) continue;

    const { attempt, provider } = claimed;
    const submission = await provider.send({
      logicalSendId: attempt.logical_send_id,
      to: attempt.recipient,
      ...(attempt.body_text === null ? {} : { text: attempt.body_text }),
      ...(attempt.template === null ? {} : { template: attempt.template }),
      ...(attempt.dlt_template_id === null ? {} : { dltTemplateId: attempt.dlt_template_id }),
    });
    const next = stateForSubmission(submission, attempt.attempts, now());

    await withTenantTransaction(pool, workspaceId, (client) => transitionMessage(client, workspaceId, attempt, next.state, next));
    logger.info('Message dispatch finished', { workspaceId, attemptId: attempt.id, channel: attempt.channel, state: next.state, providerCode: next.providerCode ?? null });

    if (next.state === 'provider_accepted') result.sent += 1;
    else if (next.state === 'needs_reconciliation') result.unknown += 1;
    else if (next.state !== 'queued') result.failed += 1;
  }

  return result;
};

export const flagStaleMessageDispatches = (pool: Pool, workspaceId: string, olderThanMinutes = 10) =>
  withTenantTransaction(pool, workspaceId, async (client) => {
    const { rows } = await client.query<{ id: string; logical_send_id: string; channel: string }>(
      `SELECT id, logical_send_id, channel FROM cta.message_attempt WHERE state = 'dispatching' AND updated_at < now() - make_interval(mins => $1) FOR UPDATE SKIP LOCKED`,
      [olderThanMinutes],
    );
    for (const row of rows) await transitionMessage(client, workspaceId, row, 'needs_reconciliation', { providerCode: 'dispatch_interrupted', source: 'stale_sweep' });
    return rows.length;
  });

export const listWorkspacesWithDueMessages = (pool: Pool): Promise<string[]> =>
  withRoutingTransaction(pool, async (client) => {
    const { rows } = await client.query<{ workspace_id: string }>('SELECT workspace_id FROM cta.list_workspaces_with_due_messages()');
    return rows.map((row) => row.workspace_id);
  });
