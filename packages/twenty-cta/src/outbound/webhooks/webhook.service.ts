import type { Pool } from 'pg';
import { z } from 'zod';

import type { EventEnvelope } from '../../contracts/event-envelope.js';
import { mentionsExcludedParty } from '../../domain/excluded-parties.js';
import { isCredentialReference, resolveCredentialReference } from '../../platform/credentials/credential-reference.js';
import { withRoutingTransaction, withTenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Logger } from '../../platform/logging/logger.js';
import type { EventPublisher } from '../../platform/outbox/outbox-relay.js';
import { webhookHeaders } from './webhook-signature.js';

export const MAX_WEBHOOK_ATTEMPTS = 8;
// Message bodies and addresses stay inside unless a subscription is allowed to see them.
const CONTENT_KEYS = new Set(['text', 'html', 'body', 'subject', 'from', 'to', 'cc', 'replyTo', 'attachments', 'media', 'contact', 'enquiry']);

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

const subscriptionSchema = z.object({
  name: z.string().min(1).max(100),
  url: z.url(),
  eventTypes: z.array(z.string().regex(/^[a-z]+(\.[a-z_]+)*(\.\*)?$|^\*$/)).min(1),
  secretRef: z.string().refine(isCredentialReference, 'Use a credential reference such as env:CTA_WEBHOOK_SECRET_PURCHASE'),
  includeContent: z.boolean().default(false),
});

export type WebhookSubscriptionInput = z.input<typeof subscriptionSchema>;

// Governed egress: HTTPS only (plain HTTP to localhost for local tests), optional host allowlist.
export const checkWebhookUrl = (url: string, environment: Record<string, string | undefined> = process.env): string | undefined => {
  const parsed = new URL(url);
  const allowed = (environment.CTA_WEBHOOK_ALLOWED_HOSTS ?? '').split(',').map((host) => host.trim().toLowerCase()).filter(Boolean);
  const local = LOCAL_HOSTS.has(parsed.hostname.replace(/^\[|\]$/g, ''));

  if (parsed.username !== '' || parsed.password !== '') return 'URL must not carry credentials';
  if (parsed.protocol !== 'https:' && !(local && environment.CTA_WEBHOOK_ALLOW_INSECURE_LOCAL === 'true')) return 'URL must use HTTPS';
  if (allowed.length > 0 && !allowed.includes(parsed.hostname.toLowerCase())) return `Host ${parsed.hostname} is not in CTA_WEBHOOK_ALLOWED_HOSTS`;
  return undefined;
};

export const createWebhookSubscription = (pool: Pool, workspaceId: string, input: WebhookSubscriptionInput, environment: Record<string, string | undefined> = process.env) =>
  withTenantTransaction(pool, workspaceId, async (client) => {
    const command = subscriptionSchema.parse(input);
    const problem = checkWebhookUrl(command.url, environment);
    if (problem !== undefined) throw new Error(problem);

    const { rows } = await client.query<{ id: string }>(
      'INSERT INTO cta.webhook_subscription (workspace_id, name, url, event_types, secret_ref, include_content) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id',
      [workspaceId, command.name, command.url, command.eventTypes, command.secretRef, command.includeContent],
    );
    return { id: (rows[0] as { id: string }).id };
  });

export const rotateWebhookSecret = (pool: Pool, workspaceId: string, name: string, newSecretRef: string) =>
  withTenantTransaction(pool, workspaceId, async (client) => {
    if (!isCredentialReference(newSecretRef)) throw new Error('Use a credential reference such as env:NAME');
    const { rowCount } = await client.query(
      'UPDATE cta.webhook_subscription SET previous_secret_ref = secret_ref, secret_ref = $2, updated_at = now() WHERE name = $1',
      [name, newSecretRef],
    );
    return rowCount === 1;
  });

// Ends the overlap once every receiver has the new secret.
export const finishWebhookRotation = (pool: Pool, workspaceId: string, name: string) =>
  withTenantTransaction(pool, workspaceId, async (client) => (await client.query('UPDATE cta.webhook_subscription SET previous_secret_ref = NULL, updated_at = now() WHERE name = $1', [name])).rowCount === 1);

export const setWebhookActive = (pool: Pool, workspaceId: string, name: string, active: boolean) =>
  withTenantTransaction(pool, workspaceId, async (client) => (await client.query('UPDATE cta.webhook_subscription SET active = $2, updated_at = now() WHERE name = $1', [name, active])).rowCount === 1);

type SubscriptionRow = { id: string; name: string; url: string; event_types: string[]; active: boolean; include_content: boolean; rotating: boolean; version: number; created_at: Date; updated_at: Date };

const SUBSCRIPTION_COLUMNS = 'id, name, url, event_types, active, include_content, previous_secret_ref IS NOT NULL AS rotating, version, created_at, updated_at';

// Secret references stay out of every read.
const toSubscription = (row: SubscriptionRow) => ({
  id: row.id, name: row.name, url: row.url, eventTypes: row.event_types, active: row.active, includeContent: row.include_content,
  rotating: row.rotating, version: row.version, createdAt: row.created_at.toISOString(), updatedAt: row.updated_at.toISOString(),
});

export type WebhookSubscriptionView = ReturnType<typeof toSubscription>;

export const listWebhookSubscriptions = (pool: Pool, workspaceId: string) =>
  withTenantTransaction(pool, workspaceId, async (client) => {
    const { rows } = await client.query<SubscriptionRow>(`SELECT ${SUBSCRIPTION_COLUMNS} FROM cta.webhook_subscription ORDER BY name`);
    return rows.map(toSubscription);
  });

export const getWebhookSubscription = (pool: Pool, workspaceId: string, id: string) =>
  withTenantTransaction(pool, workspaceId, async (client) => {
    const { rows } = await client.query<SubscriptionRow>(`SELECT ${SUBSCRIPTION_COLUMNS} FROM cta.webhook_subscription WHERE id = $1`, [id]);
    return rows[0] === undefined ? undefined : toSubscription(rows[0]);
  });

export const webhookPatchSchema = z.object({
  url: z.url().optional(),
  eventTypes: subscriptionSchema.shape.eventTypes.optional(),
  active: z.boolean().optional(),
  includeContent: z.boolean().optional(),
}).strict().refine((patch) => Object.keys(patch).length > 0, 'Nothing to change');

export type WebhookUpdateResult =
  | { outcome: 'updated'; subscription: WebhookSubscriptionView }
  | { outcome: 'not_found' }
  | { outcome: 'conflict'; currentVersion: number };

// Spec R-4-10: the write applies only if the row is still at the version the caller read.
export const updateWebhookSubscription = (
  pool: Pool, workspaceId: string, id: string, expectedVersion: number, input: z.input<typeof webhookPatchSchema>, environment: Record<string, string | undefined> = process.env,
) =>
  withTenantTransaction(pool, workspaceId, async (client): Promise<WebhookUpdateResult> => {
    const patch = webhookPatchSchema.parse(input);
    if (patch.url !== undefined) {
      const problem = checkWebhookUrl(patch.url, environment);
      if (problem !== undefined) throw new Error(problem);
    }
    const { rows } = await client.query<SubscriptionRow>(
      `UPDATE cta.webhook_subscription SET url = coalesce($3, url), event_types = coalesce($4, event_types), active = coalesce($5, active), include_content = coalesce($6, include_content)
       WHERE id = $1 AND version = $2 RETURNING ${SUBSCRIPTION_COLUMNS}`,
      [id, expectedVersion, patch.url ?? null, patch.eventTypes ?? null, patch.active ?? null, patch.includeContent ?? null],
    );
    if (rows[0] !== undefined) return { outcome: 'updated', subscription: toSubscription(rows[0]) };
    const current = await client.query<{ version: number }>('SELECT version FROM cta.webhook_subscription WHERE id = $1', [id]);
    return current.rows[0] === undefined ? { outcome: 'not_found' } : { outcome: 'conflict', currentVersion: current.rows[0].version };
  });

export const eventTypeMatches = (patterns: readonly string[], type: string) =>
  patterns.some((pattern) => pattern === '*' || pattern === type || (pattern.endsWith('.*') && type.startsWith(pattern.slice(0, -1))));

const withoutContent = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(withoutContent);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !CONTENT_KEYS.has(key)).map(([key, inner]) => [key, withoutContent(inner)]));
};

export const webhookPayload = (envelope: EventEnvelope, includeContent: boolean) => (includeContent ? envelope : { ...envelope, data: withoutContent(envelope.data) });

// Outbox publisher: records one delivery per matching subscription. Excluded-party events are
// stored as skipped and never leave the system (INSTRUCTIONS.md §4).
export const createWebhookFanOutPublisher = (pool: Pool): EventPublisher => ({
  publish: async (envelope) => {
    await withTenantTransaction(pool, envelope.tenantid, async (client) => {
      const { rows } = await client.query<{ id: string; event_types: string[]; include_content: boolean }>(
        'SELECT id, event_types, include_content FROM cta.webhook_subscription WHERE active',
      );
      const excluded = mentionsExcludedParty([JSON.stringify(envelope.data)]);

      for (const subscription of rows.filter((row) => eventTypeMatches(row.event_types, envelope.type))) {
        await client.query(
          `INSERT INTO cta.webhook_delivery (workspace_id, subscription_id, event_id, event_type, payload, state, last_error)
           VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (workspace_id, subscription_id, event_id) DO NOTHING`,
          [envelope.tenantid, subscription.id, envelope.id, envelope.type, excluded ? { id: envelope.id, type: envelope.type } : webhookPayload(envelope, subscription.include_content), excluded ? 'skipped' : 'pending', excluded ? 'excluded_party' : null],
        );
      }
    });
  },
});

type DueDelivery = { id: string; event_id: string; payload: unknown; attempts: number; url: string; secret_ref: string; previous_secret_ref: string | null; active: boolean };

export type WebhookDeliveryResult = { delivered: number; retried: number; failed: number };

const retryDelayMs = (attempts: number) => Math.min(2 ** attempts * 30_000, 6 * 3_600_000) + Math.floor(Math.random() * 5_000);

export const deliverDueWebhooks = async ({
  pool, workspaceId, logger, environment = process.env, fetchImpl = fetch, now = () => new Date(), batchSize = 50,
}: { pool: Pool; workspaceId: string; logger: Logger; environment?: Record<string, string | undefined>; fetchImpl?: typeof fetch; now?: () => Date; batchSize?: number }): Promise<WebhookDeliveryResult> => {
  const result: WebhookDeliveryResult = { delivered: 0, retried: 0, failed: 0 };

  for (let index = 0; index < batchSize; index += 1) {
    const claimed = await withTenantTransaction(pool, workspaceId, async (client) => {
      const { rows } = await client.query<DueDelivery>(
        `SELECT d.id, d.event_id, d.payload, d.attempts, s.url, s.secret_ref, s.previous_secret_ref, s.active
         FROM cta.webhook_delivery d JOIN cta.webhook_subscription s ON s.workspace_id = d.workspace_id AND s.id = d.subscription_id
         WHERE d.state = 'pending' AND d.next_attempt_at <= greatest($1::timestamptz, now())
         ORDER BY d.next_attempt_at LIMIT 1 FOR UPDATE OF d SKIP LOCKED`,
        [now()],
      );
      const delivery = rows[0];
      if (delivery === undefined) return undefined;
      await client.query("UPDATE cta.webhook_delivery SET state = 'delivering', attempts = attempts + 1, updated_at = now() WHERE id = $1", [delivery.id]);
      return { ...delivery, attempts: delivery.attempts + 1 };
    });
    if (claimed === undefined) break;

    const finish = (state: 'pending' | 'delivered' | 'failed', details: { status?: number; error?: string; nextAttemptAt?: Date }) =>
      withTenantTransaction(pool, workspaceId, (client) =>
        client.query(
          `UPDATE cta.webhook_delivery SET state = $2, last_status = $3, last_error = $4, next_attempt_at = coalesce($5, next_attempt_at),
             delivered_at = CASE WHEN $2 = 'delivered' THEN now() ELSE delivered_at END, updated_at = now() WHERE id = $1`,
          [claimed.id, state, details.status ?? null, details.error?.slice(0, 500) ?? null, details.nextAttemptAt ?? null],
        ),
      );
    const retryOrFail = async (details: { status?: number; error: string }) => {
      if (claimed.attempts >= MAX_WEBHOOK_ATTEMPTS) {
        await finish('failed', details);
        result.failed += 1;
      } else {
        await finish('pending', { ...details, nextAttemptAt: new Date(now().getTime() + retryDelayMs(claimed.attempts)) });
        result.retried += 1;
      }
    };

    const problem = !claimed.active ? 'subscription_inactive' : checkWebhookUrl(claimed.url, environment);
    if (problem !== undefined) {
      await finish('failed', { error: problem });
      result.failed += 1;
      continue;
    }

    let secrets: string[];
    try {
      secrets = [claimed.secret_ref, claimed.previous_secret_ref].filter((reference): reference is string => reference !== null).map((reference) => resolveCredentialReference(reference, environment));
    } catch (error) {
      await retryOrFail({ error: error instanceof Error ? error.message : 'secret_unavailable' });
      continue;
    }

    const body = JSON.stringify(claimed.payload);
    try {
      const response = await fetchImpl(claimed.url, {
        method: 'POST',
        headers: webhookHeaders(secrets, claimed.event_id, Math.floor(now().getTime() / 1000), body, String((claimed.payload as { schemaversion?: string }).schemaversion ?? '1')),
        body,
        redirect: 'manual',
        signal: AbortSignal.timeout(10_000),
      });
      if (response.status >= 200 && response.status < 300) {
        await finish('delivered', { status: response.status });
        result.delivered += 1;
      } else if (response.status === 408 || response.status === 429 || response.status >= 500) {
        await retryOrFail({ status: response.status, error: `http_${response.status}` });
      } else {
        await finish('failed', { status: response.status, error: `http_${response.status}` });
        result.failed += 1;
      }
    } catch (error) {
      await retryOrFail({ error: error instanceof Error ? error.message : 'network_error' });
    }
    logger.info('Webhook delivery attempt', { workspaceId, deliveryId: claimed.id, attempts: claimed.attempts });
  }

  return result;
};

// A crash mid-delivery leaves 'delivering'; receivers dedupe by webhook-id, so it is safe to resend.
export const requeueStaleWebhookDeliveries = (pool: Pool, workspaceId: string, olderThanMinutes = 10) =>
  withTenantTransaction(pool, workspaceId, async (client) =>
    (await client.query("UPDATE cta.webhook_delivery SET state = 'pending', updated_at = now() WHERE state = 'delivering' AND updated_at < now() - make_interval(mins => $1)", [olderThanMinutes])).rowCount ?? 0,
  );

export const listWorkspacesWithDueWebhooks = (pool: Pool): Promise<string[]> =>
  withRoutingTransaction(pool, async (client) => {
    const { rows } = await client.query<{ workspace_id: string }>('SELECT workspace_id FROM cta.list_workspaces_with_due_webhooks()');
    return rows.map((row) => row.workspace_id);
  });
