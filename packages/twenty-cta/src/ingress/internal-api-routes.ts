import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

import type { Pool } from 'pg';
import { z } from 'zod';

import { getAiSpendReport } from '../ai/ai-budget.service.js';
import type { AiGateway } from '../ai/ai-gateway.js';
import { COMMAND_PLAN_TASK } from '../ai/tasks/command-plan.task.js';
import { DOCUMENT_EXTRACT_TASK } from '../ai/tasks/document-extract.task.js';
import { readCtaSendRules } from '../domain/policy/cta-send-rules.js';
import { recordEmailVerifications, verificationInputSchema } from '../domain/policy/email-verification-store.js';
import { addSuppression } from '../domain/suppression/suppression-store.js';
import { getCampaignReport } from '../outbound/email/campaign-report.js';
import { enqueueEmail, getDeliveryAttempt } from '../outbound/email/email-dispatch.service.js';
import { enqueueMessage, getMessageAttempt } from '../outbound/messaging/message-dispatch.service.js';
import { withTenantTransaction } from '../platform/database/tenant-transaction.js';
import type { Logger } from '../platform/logging/logger.js';

const MESSAGES_PATH = '/internal/v1/messages';
const CHANNEL_MESSAGES_PATH = '/internal/v1/channel-messages';
const SUPPRESSIONS_PATH = '/internal/v1/suppressions';
const HEALTH_PATH = '/internal/v1/health';
const VERIFICATIONS_PATH = '/internal/v1/email-verifications';
const CAMPAIGN_REPORT_PATH = /^\/internal\/v1\/campaigns\/([A-Za-z0-9._:-]{1,100})\/report$/;
const ATTEMPT_PATH = /^\/internal\/v1\/delivery-attempts\/([0-9a-f-]{36})$/;
const MESSAGE_ATTEMPT_PATH = /^\/internal\/v1\/message-attempts\/([0-9a-f-]{36})$/;
const MAX_BODY_BYTES = 256 * 1024;
// Photos and PDFs for document reading travel base64-encoded.
const MAX_DOCUMENT_BODY_BYTES = 12 * 1024 * 1024;
const DOCUMENT_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf']);

const sendJson = (response: ServerResponse, status: number, body: unknown) => {
  response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  response.end(JSON.stringify(body));
};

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

export const isAuthorized = (request: IncomingMessage, token: string | undefined) => {
  const provided = Buffer.from((request.headers.authorization ?? '').replace(/^Bearer /, ''));
  const expected = Buffer.from(token ?? '');
  return expected.length >= 32 && provided.length === expected.length && timingSafeEqual(provided, expected);
};

export type InternalApiContext = { pool: Pool; logger: Logger; token: string | undefined; aiGateway?: AiGateway | undefined; now?: () => Date; environment?: Record<string, string | undefined>; adapterKeys?: string[] };

// Spec §12.2 "POST /messages returns an operation ID and an inspectable status resource". Used by
// the CTA app inside the same deployment; a queued send still passes every dispatch gate later.
export const handleInternalApiRoute = async (request: IncomingMessage, response: ServerResponse, path: string, { pool, logger, token, aiGateway, now = () => new Date(), environment = process.env, adapterKeys = [] }: InternalApiContext): Promise<boolean> => {
  const attemptMatch = ATTEMPT_PATH.exec(path);
  const messageAttemptMatch = MESSAGE_ATTEMPT_PATH.exec(path);
  const campaignReportMatch = CAMPAIGN_REPORT_PATH.exec(path);

  if (path !== MESSAGES_PATH && path !== CHANNEL_MESSAGES_PATH && attemptMatch === null && messageAttemptMatch === null && campaignReportMatch === null && !path.startsWith('/internal/v1/ai/') && path !== SUPPRESSIONS_PATH && path !== HEALTH_PATH && path !== VERIFICATIONS_PATH) {
    return false;
  }
  if (!isAuthorized(request, token)) {
    sendJson(response, 401, { code: 'UNAUTHORIZED' });
    return true;
  }

  const workspace = z.uuid().safeParse(request.headers['x-cta-workspace-id']);
  if (!workspace.success) {
    sendJson(response, 400, { code: 'WORKSPACE_REQUIRED' });
    return true;
  }

  if (attemptMatch !== null && request.method === 'GET') {
    const attempt = await getDeliveryAttempt(pool, workspace.data, attemptMatch[1] as string);
    sendJson(response, attempt === undefined ? 404 : 200, attempt ?? { code: 'NOT_FOUND' });
    return true;
  }
  if (path === MESSAGES_PATH && request.method === 'POST') {
    try {
      const queued = await enqueueEmail(pool, workspace.data, (await readJson(request)) as never);
      logger.info('Email queued', { workspaceId: workspace.data, attemptId: queued.attemptId, created: queued.created });
      sendJson(response, queued.created ? 202 : 200, { operationId: queued.attemptId, state: queued.state, statusUrl: `/internal/v1/delivery-attempts/${queued.attemptId}` });
    } catch (error) {
      sendJson(response, 400, { code: 'INVALID_MESSAGE', detail: error instanceof z.ZodError ? error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`) : 'Unreadable request' });
    }
    return true;
  }

  if (campaignReportMatch !== null && request.method === 'GET') {
    sendJson(response, 200, await getCampaignReport(pool, workspace.data, campaignReportMatch[1] as string));
    return true;
  }
  // The CRM pushes ListClean results here; the send gate reads them at dispatch.
  if (path === VERIFICATIONS_PATH && request.method === 'POST') {
    const body = z.object({ verifications: z.array(verificationInputSchema).min(1).max(500) }).safeParse(await readJson(request).catch(() => undefined));
    if (!body.success) {
      sendJson(response, 400, { code: 'INVALID_VERIFICATIONS' });
      return true;
    }
    sendJson(response, 200, { recorded: await recordEmailVerifications(pool, workspace.data, body.data.verifications) });
    return true;
  }

  if (messageAttemptMatch !== null && request.method === 'GET') {
    const attempt = await getMessageAttempt(pool, workspace.data, messageAttemptMatch[1] as string);
    sendJson(response, attempt === undefined ? 404 : 200, attempt ?? { code: 'NOT_FOUND' });
    return true;
  }
  // WhatsApp and SMS: queued here, every gate applied at dispatch like email.
  if (path === CHANNEL_MESSAGES_PATH && request.method === 'POST') {
    try {
      const queued = await enqueueMessage(pool, workspace.data, (await readJson(request)) as never);
      logger.info('Channel message queued', { workspaceId: workspace.data, attemptId: queued.attemptId, created: queued.created });
      sendJson(response, queued.created ? 202 : 200, { operationId: queued.attemptId, state: queued.state, statusUrl: `/internal/v1/message-attempts/${queued.attemptId}` });
    } catch (error) {
      sendJson(response, 400, { code: 'INVALID_MESSAGE', detail: error instanceof z.ZodError ? error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`) : error instanceof Error ? error.message : 'Unreadable request' });
    }
    return true;
  }

  // Switch states and counts only, never payloads: feeds the CRM health dashboard.
  if (path === HEALTH_PATH && request.method === 'GET') {
    const counts = await withTenantTransaction(pool, workspace.data, async (client) => {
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
    sendJson(response, 200, {
      outboundEmailEnabled: environment.CTA_OUTBOUND_EMAIL_ENABLED === 'true',
      outboundMessagingEnabled: environment.CTA_OUTBOUND_MESSAGING_ENABLED === 'true',
      testRecipientDomains: (environment.CTA_OUTBOUND_TEST_RECIPIENT_DOMAINS ?? '').split(',').filter(Boolean),
      aiEnabled: aiGateway !== undefined,
      payloadEncryption: Boolean(environment.CTA_PAYLOAD_ENCRYPTION_KEYS),
      emailSendRules: readCtaSendRules(environment),
      adapters: adapterKeys,
      ...counts,
    });
    return true;
  }
  if (path === '/internal/v1/ai/spend' && request.method === 'GET') {
    sendJson(response, 200, await getAiSpendReport(pool, workspace.data, now().toISOString().slice(0, 7)));
    return true;
  }
  if (path === SUPPRESSIONS_PATH && request.method === 'POST') {
    const body = z.object({ email: z.email(), reason: z.string().max(200).optional(), actor: z.string().max(200) }).safeParse(await readJson(request).catch(() => undefined));
    if (!body.success) {
      sendJson(response, 400, { code: 'INVALID_SUPPRESSION' });
      return true;
    }
    const outcome = await addSuppression(pool, workspace.data, { email: body.data.email, scope: 'global', reason: 'manual', source: 'owner_command', evidence: { actor: body.data.actor, note: body.data.reason ?? null } });
    sendJson(response, 200, { outcome });
    return true;
  }
  if ((path === '/internal/v1/ai/command-plan' || path === '/internal/v1/ai/document-extract') && request.method === 'POST') {
    if (aiGateway === undefined) {
      sendJson(response, 200, { status: 'disabled', reason: 'AI is not configured on this server' });
      return true;
    }
    const raw = await readJson(request, path.endsWith('document-extract') ? MAX_DOCUMENT_BODY_BYTES : MAX_BODY_BYTES).catch(() => undefined);
    const context = { workspaceId: workspace.data, correlationId: `command:${now().getTime()}` };

    if (path.endsWith('command-plan')) {
      const input = z.object({
        text: z.string().min(1).max(4000),
        tools: z.array(z.object({ name: z.string(), description: z.string(), parameters: z.record(z.string(), z.unknown()) })).max(60),
        conversation: z.array(z.object({ role: z.enum(['owner', 'crm']), text: z.string().max(1000) })).max(10).optional(),
      }).safeParse(raw);
      if (!input.success) {
        sendJson(response, 400, { code: 'INVALID_COMMAND_PLAN_REQUEST' });
        return true;
      }
      sendJson(response, 200, await aiGateway.runTask(COMMAND_PLAN_TASK, { ...input.data, today: now().toISOString().slice(0, 10) }, context));
      return true;
    }

    const input = z.object({
      attachments: z.array(z.object({ mediaType: z.string().refine((type) => DOCUMENT_TYPES.has(type)), dataBase64: z.string().min(1) })).min(1).max(5),
      hint: z.string().max(500).optional(),
    }).safeParse(raw);
    if (!input.success) {
      sendJson(response, 400, { code: 'INVALID_DOCUMENT_REQUEST' });
      return true;
    }
    sendJson(response, 200, await aiGateway.runTask(DOCUMENT_EXTRACT_TASK, input.data, context));
    return true;
  }

  sendJson(response, 405, { code: 'METHOD_NOT_ALLOWED' });
  return true;
};
