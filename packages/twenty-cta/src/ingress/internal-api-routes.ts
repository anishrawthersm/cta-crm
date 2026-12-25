import type { IncomingMessage, ServerResponse } from 'node:http';

import type { Pool } from 'pg';
import { z } from 'zod';

import { getAiSpendReport } from '../ai/ai-budget.service.js';
import type { AiGateway } from '../ai/ai-gateway.js';
import { COMMAND_PLAN_TASK } from '../ai/tasks/command-plan.task.js';
import { DOCUMENT_EXTRACT_TASK } from '../ai/tasks/document-extract.task.js';
import { readCtaSendRules } from '../domain/policy/cta-send-rules.js';
import { describePause, pauseRequestSchema, resumeRequestSchema, settingsChangeSchema } from '../domain/policy/operator-controls.js';
import { recordEmailVerifications, verificationInputSchema } from '../domain/policy/email-verification-store.js';
import { addSuppression } from '../domain/suppression/suppression-store.js';
import { getCampaignReport } from '../outbound/email/campaign-report.js';
import { enqueueEmail, getDeliveryAttempt } from '../outbound/email/email-dispatch.service.js';
import { enqueueMessage, getMessageAttempt } from '../outbound/messaging/message-dispatch.service.js';
import {
  createWebhookSubscription,
  getWebhookSubscription,
  listWebhookSubscriptions,
  updateWebhookSubscription,
  type WebhookSubscriptionInput,
} from '../outbound/webhooks/webhook.service.js';
import { auditQuerySchema, listAuditEntries } from '../platform/audit/api-audit.store.js';
import { withTenantTransaction } from '../platform/database/tenant-transaction.js';
import { changePause, getCurrentSettings, listSettingsVersions, previewSettingsChange, publishSettingsPreview } from '../platform/operator/operator-settings.store.js';
import { readOperatorStatus } from '../platform/operator/operator-status.js';
import type { Logger } from '../platform/logging/logger.js';
import type { ServiceKeyScope } from '../platform/service-keys/service-key.js';
import {
  auditInternalCall,
  authenticateInternalCall,
  INTERNAL_ERRORS,
  internalProblem,
  principalHasScope,
  type InternalErrorCode,
  type Principal,
} from './internal-access.js';

export { isAuthorized } from './internal-access.js';

const INTERNAL_PREFIX = '/internal/v1/';
const MAX_BODY_BYTES = 256 * 1024;
// Photos and PDFs for document reading travel base64-encoded.
const MAX_DOCUMENT_BODY_BYTES = 12 * 1024 * 1024;
const DOCUMENT_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf']);
const UUID = '([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})';

type Reply = { status: number; body: unknown; headers?: Record<string, string>; code?: string | null; targetId?: string | null };

type RouteContext = {
  request: IncomingMessage;
  match: RegExpExecArray;
  workspaceId: string;
  principal: Principal;
  correlationId: string;
  pool: Pool;
  logger: Logger;
  aiGateway: AiGateway | undefined;
  now: () => Date;
  environment: Record<string, string | undefined>;
  adapterKeys: string[];
  query: URLSearchParams;
};

// A route takes any one of its scopes; managing webhooks includes reading them.
type Route = { method: string; pattern: RegExp; action: string; scope: ServiceKeyScope | readonly ServiceKeyScope[]; handle: (context: RouteContext) => Promise<Reply> };

const readJson = (request: IncomingMessage, maxBytes = MAX_BODY_BYTES): Promise<unknown> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        request.destroy();
        reject(new Error('Body too large'));
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (error) {
        reject(error);
      }
    });
    request.on('error', reject);
  });

const ok = (body: unknown, status = 200, extra: Omit<Reply, 'status' | 'body'> = {}): Reply => ({ status, body, ...extra });

const fail = (code: InternalErrorCode, correlationId: string, detail?: string | string[], extra: Record<string, unknown> = {}): Reply => ({
  status: INTERNAL_ERRORS[code].status,
  body: internalProblem(code, correlationId, detail, extra),
  code,
});

const issues = (error: unknown) => (error instanceof z.ZodError ? error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`) : error instanceof Error ? error.message : 'Unreadable request');

// Accepts "3", W/"3" or 3: the ETag returned on reads is the row's version number.
export const parseIfMatch = (header: string | string[] | undefined): number | undefined => {
  const value = (Array.isArray(header) ? header[0] : header)?.trim().replace(/^W\//, '').replace(/^"(.*)"$/, '$1');
  return value !== undefined && /^[1-9]\d{0,9}$/.test(value) ? Number(value) : undefined;
};

const etag = (version: number) => `"${version}"`;

const previewRequestSchema = z.union([
  z.object({ change: settingsChangeSchema, actor: z.string().trim().min(1).max(200) }).strict(),
  z.object({ restoreVersion: z.number().int().min(0), actor: z.string().trim().min(1).max(200) }).strict(),
]);
const publishRequestSchema = z.object({ actor: z.string().trim().min(1).max(200), note: z.string().trim().min(1).max(500) });

const ROUTES: Route[] = [
  {
    method: 'GET', pattern: new RegExp(`^/internal/v1/delivery-attempts/${UUID}$`), action: 'delivery-attempts.read', scope: 'read-only',
    handle: async ({ pool, workspaceId, match, correlationId }) => {
      const attempt = await getDeliveryAttempt(pool, workspaceId, match[1] as string);
      return attempt === undefined ? fail('NOT_FOUND', correlationId) : ok(attempt);
    },
  },
  {
    method: 'POST', pattern: /^\/internal\/v1\/messages$/, action: 'messages.create', scope: 'messages:write',
    handle: async ({ pool, workspaceId, request, logger, correlationId }) => {
      try {
        const queued = await enqueueEmail(pool, workspaceId, (await readJson(request)) as never);
        logger.info('Email queued', { workspaceId, attemptId: queued.attemptId, created: queued.created });
        return ok({ operationId: queued.attemptId, state: queued.state, statusUrl: `/internal/v1/delivery-attempts/${queued.attemptId}` }, queued.created ? 202 : 200, { targetId: queued.attemptId });
      } catch (error) {
        return fail('INVALID_MESSAGE', correlationId, error instanceof z.ZodError ? issues(error) : 'Unreadable request');
      }
    },
  },
  {
    method: 'GET', pattern: /^\/internal\/v1\/campaigns\/([A-Za-z0-9._:-]{1,100})\/report$/, action: 'campaigns.report', scope: 'read-only',
    handle: async ({ pool, workspaceId, match }) => ok(await getCampaignReport(pool, workspaceId, match[1] as string)),
  },
  // The CRM pushes ListClean results here; the send gate reads them at dispatch.
  {
    method: 'POST', pattern: /^\/internal\/v1\/email-verifications$/, action: 'email-verifications.record', scope: 'verifications:write',
    handle: async ({ pool, workspaceId, request, correlationId }) => {
      const body = z.object({ verifications: z.array(verificationInputSchema).min(1).max(500) }).safeParse(await readJson(request).catch(() => undefined));
      if (!body.success) return fail('INVALID_VERIFICATIONS', correlationId);
      return ok({ recorded: await recordEmailVerifications(pool, workspaceId, body.data.verifications) });
    },
  },
  {
    method: 'GET', pattern: new RegExp(`^/internal/v1/message-attempts/${UUID}$`), action: 'message-attempts.read', scope: 'read-only',
    handle: async ({ pool, workspaceId, match, correlationId }) => {
      const attempt = await getMessageAttempt(pool, workspaceId, match[1] as string);
      return attempt === undefined ? fail('NOT_FOUND', correlationId) : ok(attempt);
    },
  },
  // WhatsApp and SMS: queued here, every gate applied at dispatch like email.
  {
    method: 'POST', pattern: /^\/internal\/v1\/channel-messages$/, action: 'channel-messages.create', scope: 'messages:write',
    handle: async ({ pool, workspaceId, request, logger, correlationId }) => {
      try {
        const queued = await enqueueMessage(pool, workspaceId, (await readJson(request)) as never);
        logger.info('Channel message queued', { workspaceId, attemptId: queued.attemptId, created: queued.created });
        return ok({ operationId: queued.attemptId, state: queued.state, statusUrl: `/internal/v1/message-attempts/${queued.attemptId}` }, queued.created ? 202 : 200, { targetId: queued.attemptId });
      } catch (error) {
        return fail('INVALID_MESSAGE', correlationId, issues(error));
      }
    },
  },
  // Switch states and counts only, never payloads: feeds the CRM health dashboard.
  {
    method: 'GET', pattern: /^\/internal\/v1\/health$/, action: 'health.read', scope: 'read-only',
    handle: async ({ pool, workspaceId, environment, aiGateway, adapterKeys }) => {
      const counts = await withTenantTransaction(pool, workspaceId, async (client) => {
        const connections = await client.query<{ adapter_key: string; state: string; n: string }>('SELECT adapter_key, state, count(*) AS n FROM cta.channel_connection WHERE deleted_at IS NULL GROUP BY 1, 2');
        const deliveries = await client.query<{ state: string; n: string }>('SELECT state, count(*) AS n FROM cta.delivery_attempt GROUP BY 1');
        const messages = await client.query<{ state: string; n: string }>('SELECT state, count(*) AS n FROM cta.message_attempt GROUP BY 1');
        const receipts = await client.query<{ processing_state: string; n: string }>('SELECT processing_state, count(*) AS n FROM cta.inbound_receipt GROUP BY 1');
        return {
          connections: connections.rows.map((row) => ({ adapterKey: row.adapter_key, state: row.state, count: Number(row.n) })),
          deliveries: Object.fromEntries(deliveries.rows.map((row) => [row.state, Number(row.n)])),
          messages: Object.fromEntries(messages.rows.map((row) => [row.state, Number(row.n)])),
          receipts: Object.fromEntries(receipts.rows.map((row) => [row.processing_state, Number(row.n)])),
        };
      });
      return ok({
        outboundEmailEnabled: environment.CTA_OUTBOUND_EMAIL_ENABLED === 'true',
        outboundMessagingEnabled: environment.CTA_OUTBOUND_MESSAGING_ENABLED === 'true',
        testRecipientDomains: (environment.CTA_OUTBOUND_TEST_RECIPIENT_DOMAINS ?? '').split(',').filter(Boolean),
        aiEnabled: aiGateway !== undefined,
        payloadEncryption: Boolean(environment.CTA_PAYLOAD_ENCRYPTION_KEYS),
        emailSendRules: readCtaSendRules(environment),
        adapters: adapterKeys,
        ...counts,
      });
    },
  },
  {
    method: 'GET', pattern: /^\/internal\/v1\/ai\/spend$/, action: 'ai.spend', scope: 'read-only',
    handle: async ({ pool, workspaceId, now }) => ok(await getAiSpendReport(pool, workspaceId, now().toISOString().slice(0, 7))),
  },
  {
    method: 'POST', pattern: /^\/internal\/v1\/suppressions$/, action: 'suppressions.add', scope: 'suppressions:write',
    handle: async ({ pool, workspaceId, request, correlationId }) => {
      const body = z.object({ email: z.email(), reason: z.string().max(200).optional(), actor: z.string().max(200) }).safeParse(await readJson(request).catch(() => undefined));
      if (!body.success) return fail('INVALID_SUPPRESSION', correlationId);
      const outcome = await addSuppression(pool, workspaceId, { email: body.data.email, scope: 'global', reason: 'manual', source: 'owner_command', evidence: { actor: body.data.actor, note: body.data.reason ?? null } });
      return ok({ outcome });
    },
  },
  {
    method: 'POST', pattern: /^\/internal\/v1\/ai\/command-plan$/, action: 'ai.command-plan', scope: 'ai:use',
    handle: async ({ aiGateway, request, workspaceId, now, correlationId }) => {
      if (aiGateway === undefined) return ok({ status: 'disabled', reason: 'AI is not configured on this server' });
      const input = z.object({
        text: z.string().min(1).max(4000),
        tools: z.array(z.object({ name: z.string(), description: z.string(), parameters: z.record(z.string(), z.unknown()) })).max(60),
        conversation: z.array(z.object({ role: z.enum(['owner', 'crm']), text: z.string().max(1000) })).max(10).optional(),
      }).safeParse(await readJson(request).catch(() => undefined));
      if (!input.success) return fail('INVALID_COMMAND_PLAN_REQUEST', correlationId);
      return ok(await aiGateway.runTask(COMMAND_PLAN_TASK, { ...input.data, today: now().toISOString().slice(0, 10) }, { workspaceId, correlationId: `command:${correlationId}` }));
    },
  },
  {
    method: 'POST', pattern: /^\/internal\/v1\/ai\/document-extract$/, action: 'ai.document-extract', scope: 'ai:use',
    handle: async ({ aiGateway, request, workspaceId, correlationId }) => {
      if (aiGateway === undefined) return ok({ status: 'disabled', reason: 'AI is not configured on this server' });
      const input = z.object({
        attachments: z.array(z.object({ mediaType: z.string().refine((type) => DOCUMENT_TYPES.has(type)), dataBase64: z.string().min(1) })).min(1).max(5),
        hint: z.string().max(500).optional(),
      }).safeParse(await readJson(request, MAX_DOCUMENT_BODY_BYTES).catch(() => undefined));
      if (!input.success) return fail('INVALID_DOCUMENT_REQUEST', correlationId);
      return ok(await aiGateway.runTask(DOCUMENT_EXTRACT_TASK, input.data, { workspaceId, correlationId: `command:${correlationId}` }));
    },
  },
  {
    method: 'GET', pattern: /^\/internal\/v1\/webhook-subscriptions$/, action: 'webhook-subscriptions.list', scope: ['read-only', 'webhooks:manage'],
    handle: async ({ pool, workspaceId }) => ok({ items: await listWebhookSubscriptions(pool, workspaceId) }),
  },
  {
    method: 'POST', pattern: /^\/internal\/v1\/webhook-subscriptions$/, action: 'webhook-subscriptions.create', scope: 'webhooks:manage',
    handle: async ({ pool, workspaceId, request, environment, correlationId }) => {
      const body = await readJson(request).catch(() => undefined);
      try {
        const { id } = await createWebhookSubscription(pool, workspaceId, (body ?? {}) as WebhookSubscriptionInput, environment);
        const created = await getWebhookSubscription(pool, workspaceId, id);
        return ok(created, 201, { headers: { etag: etag(1), location: `/internal/v1/webhook-subscriptions/${id}` }, targetId: id });
      } catch (error) {
        if ((error as { code?: string }).code === '23505') return fail('NAME_TAKEN', correlationId);
        return fail('INVALID_WEBHOOK_SUBSCRIPTION', correlationId, issues(error));
      }
    },
  },
  {
    method: 'GET', pattern: new RegExp(`^/internal/v1/webhook-subscriptions/${UUID}$`), action: 'webhook-subscriptions.read', scope: ['read-only', 'webhooks:manage'],
    handle: async ({ pool, workspaceId, match, correlationId }) => {
      const subscription = await getWebhookSubscription(pool, workspaceId, match[1] as string);
      return subscription === undefined ? fail('NOT_FOUND', correlationId) : ok(subscription, 200, { headers: { etag: etag(subscription.version) } });
    },
  },
  {
    method: 'PATCH', pattern: new RegExp(`^/internal/v1/webhook-subscriptions/${UUID}$`), action: 'webhook-subscriptions.update', scope: 'webhooks:manage',
    handle: async ({ pool, workspaceId, match, request, environment, correlationId }) => {
      const expected = parseIfMatch(request.headers['if-match']);
      if (expected === undefined) return fail('VERSION_REQUIRED', correlationId);
      const body = await readJson(request).catch(() => undefined);
      try {
        const result = await updateWebhookSubscription(pool, workspaceId, match[1] as string, expected, (body ?? {}) as never, environment);
        if (result.outcome === 'not_found') return fail('NOT_FOUND', correlationId);
        if (result.outcome === 'conflict') {
          const conflict = fail('VERSION_CONFLICT', correlationId, `You sent version ${expected}; it is now at ${result.currentVersion}. Read it again and reapply your change.`, { currentVersion: result.currentVersion });
          return { ...conflict, headers: { etag: etag(result.currentVersion) } };
        }
        return ok(result.subscription, 200, { headers: { etag: etag(result.subscription.version) } });
      } catch (error) {
        return fail('INVALID_WEBHOOK_SUBSCRIPTION', correlationId, issues(error));
      }
    },
  },
  {
    method: 'GET', pattern: /^\/internal\/v1\/audit$/, action: 'audit.read', scope: 'audit:read',
    handle: async ({ pool, workspaceId, query, correlationId }) => {
      const parsed = auditQuerySchema.safeParse(Object.fromEntries(query.entries()));
      if (!parsed.success) return fail('INVALID_AUDIT_QUERY', correlationId, issues(parsed.error));
      return ok(await listAuditEntries(pool, workspaceId, parsed.data));
    },
  },
  // Spec R-7-4: one place to stop sends and see what is held, and R-2.1-5 versioned settings.
  {
    method: 'GET', pattern: /^\/internal\/v1\/operator\/status$/, action: 'operator.status', scope: ['read-only', 'controls:manage'],
    handle: async ({ pool, workspaceId, environment, aiGateway, now }) => ok(await readOperatorStatus(pool, workspaceId, { environment, aiEnabled: aiGateway !== undefined, now: now() })),
  },
  {
    method: 'POST', pattern: /^\/internal\/v1\/operator\/(pauses|resumes)$/, action: 'operator.pause-change', scope: 'controls:manage',
    handle: async ({ pool, workspaceId, match, request, principal, now, correlationId }) => {
      const pausing = match[1] === 'pauses';
      const body = (pausing ? pauseRequestSchema : resumeRequestSchema).safeParse(await readJson(request).catch(() => undefined));
      if (!body.success) return fail('INVALID_CONTROL', correlationId, issues(body.error));
      const { actor, reason, ...target } = body.data;
      const result = await changePause(pool, workspaceId, pausing
        ? { kind: 'pause', target, reason: reason as string, actor, principal: principal.name }
        : { kind: 'resume', target, reason, actor, principal: principal.name }, now());
      return ok(result, 200, { targetId: describePause(target), code: result.outcome.toUpperCase() });
    },
  },
  {
    method: 'GET', pattern: /^\/internal\/v1\/operator\/settings$/, action: 'operator.settings.read', scope: ['read-only', 'controls:manage'],
    handle: async ({ pool, workspaceId }) => {
      const current = await getCurrentSettings(pool, workspaceId);
      return ok(current, 200, { headers: { etag: etag(current.version) } });
    },
  },
  {
    method: 'GET', pattern: /^\/internal\/v1\/operator\/settings\/versions$/, action: 'operator.settings.versions', scope: ['read-only', 'controls:manage'],
    handle: async ({ pool, workspaceId }) => ok({ items: await listSettingsVersions(pool, workspaceId) }),
  },
  {
    method: 'POST', pattern: /^\/internal\/v1\/operator\/settings\/previews$/, action: 'operator.settings.preview', scope: 'controls:manage',
    handle: async ({ pool, workspaceId, request, now, correlationId }) => {
      const body = previewRequestSchema.safeParse(await readJson(request).catch(() => undefined));
      if (!body.success) return fail('INVALID_SETTINGS_CHANGE', correlationId, issues(body.error));
      const result = await previewSettingsChange(pool, workspaceId, 'change' in body.data ? { change: body.data.change, actor: body.data.actor } : { restoreVersion: body.data.restoreVersion, actor: body.data.actor }, now());
      if (result.outcome === 'unknown_version') return fail('NOT_FOUND', correlationId, 'No settings version with that number.');
      return ok(result, result.outcome === 'previewed' ? 201 : 200, result.outcome === 'previewed' ? { targetId: result.previewId } : {});
    },
  },
  {
    method: 'POST', pattern: new RegExp(`^/internal/v1/operator/settings/previews/${UUID}/publish$`), action: 'operator.settings.publish', scope: 'controls:manage',
    handle: async ({ pool, workspaceId, match, request, principal, now, correlationId }) => {
      const body = publishRequestSchema.safeParse(await readJson(request).catch(() => undefined));
      if (!body.success) return fail('INVALID_SETTINGS_CHANGE', correlationId, issues(body.error));
      const result = await publishSettingsPreview(pool, workspaceId, match[1] as string, { ...body.data, principal: principal.name }, now());
      switch (result.outcome) {
        case 'published': return ok(result, 201);
        case 'not_found': return fail('NOT_FOUND', correlationId);
        case 'expired': return fail('PREVIEW_EXPIRED', correlationId);
        case 'already_published': return fail('PREVIEW_USED', correlationId);
        case 'conflict': return fail('VERSION_CONFLICT', correlationId, `Settings moved to version ${result.currentVersion} after this preview. Preview the change again.`, { currentVersion: result.currentVersion });
      }
    },
  },
];

const scopesOf = (route: Route): readonly ServiceKeyScope[] => (typeof route.scope === 'string' ? [route.scope] : route.scope);

export const INTERNAL_ROUTE_CATALOGUE = ROUTES.map((route) => ({ method: route.method, pattern: route.pattern.source, action: route.action, scopes: scopesOf(route) }));

export type InternalApiContext = {
  pool: Pool;
  logger: Logger;
  token: string | undefined;
  correlationId: string;
  aiGateway?: AiGateway | undefined;
  now?: () => Date;
  environment?: Record<string, string | undefined>;
  adapterKeys?: string[];
};

const send = (response: ServerResponse, correlationId: string, reply: Reply) => {
  response.writeHead(reply.status, {
    'content-type': reply.status >= 400 ? 'application/problem+json' : 'application/json',
    'cache-control': 'no-store',
    'x-correlation-id': correlationId,
    ...reply.headers,
  });
  response.end(JSON.stringify(reply.body));
};

// Spec §12.2 internal API for the CTA app and agents (R-4-8, R-4-10). Every authenticated call,
// and every refusal of a known key, leaves one audit row; bodies and secrets never do.
export const handleInternalApiRoute = async (
  request: IncomingMessage,
  response: ServerResponse,
  path: string,
  { pool, logger, token, correlationId, aiGateway, now = () => new Date(), environment = process.env, adapterKeys = [] }: InternalApiContext,
): Promise<boolean> => {
  if (!path.startsWith(INTERNAL_PREFIX)) return false;

  const method = request.method ?? 'GET';
  const workspace = z.uuid().safeParse(request.headers['x-cta-workspace-id']);
  const workspaceId = workspace.success ? workspace.data : undefined;
  const access = await authenticateInternalCall(request, { pool, adminToken: token, workspaceId, now: now() });

  const candidates = ROUTES.filter((route) => route.pattern.test(path));
  const route = candidates.find((candidate) => candidate.method === method);
  const action = route?.action ?? 'unknown';

  if (!access.ok) {
    const reply = fail(access.code, correlationId);
    if (access.principal !== undefined && workspaceId !== undefined) {
      await auditInternalCall({ pool, logger, workspaceId, principal: access.principal, correlationId, action, method, path, status: reply.status, code: access.code });
    } else {
      logger.warn('Internal API call refused', { correlationId, path, code: access.code });
    }
    send(response, correlationId, reply);
    return true;
  }

  const principal = access.principal;
  const ownWorkspace = workspaceId as string;
  let reply: Reply;
  if (route === undefined) {
    reply = candidates.length > 0
      ? { ...fail('METHOD_NOT_ALLOWED', correlationId), headers: { allow: candidates.map((candidate) => candidate.method).join(', ') } }
      : fail('NOT_FOUND', correlationId);
  } else if (!scopesOf(route).some((scope) => principalHasScope(principal, scope))) {
    const required = scopesOf(route).join(' or ');
    reply = fail('SCOPE_REQUIRED', correlationId, `This call needs the ${required} scope.`, { requiredScope: required });
  } else {
    try {
      reply = await route.handle({
        request, match: route.pattern.exec(path) as RegExpExecArray, workspaceId: ownWorkspace, principal, correlationId, pool, logger, aiGateway, now, environment, adapterKeys,
        query: new URL(request.url ?? path, 'http://internal.local').searchParams,
      });
    } catch (error) {
      logger.error('Internal API call failed', { correlationId, action, error });
      reply = fail('INTERNAL_ERROR', correlationId);
    }
  }

  const targetId = reply.targetId ?? (route === undefined ? null : (route.pattern.exec(path)?.[1] ?? null));
  await auditInternalCall({ pool, logger, workspaceId: ownWorkspace, principal, correlationId, action, method, path, targetId, status: reply.status, code: reply.code ?? null });
  send(response, correlationId, reply);
  return true;
};
