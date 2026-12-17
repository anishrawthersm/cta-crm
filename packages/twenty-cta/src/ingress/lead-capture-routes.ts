import type { IncomingMessage, ServerResponse } from 'node:http';

import type { Pool } from 'pg';
import { z } from 'zod';

import { recordLeadRefusal, submitLead, type LeadDecision } from '../domain/lead-capture/lead-submission.service.js';
import {
  clientAddress,
  DEFAULT_LEAD_RATE_LIMITS,
  isOriginAllowed,
  parseLeadBody,
  type LeadChannel,
  type LeadRefusalCode,
} from '../domain/lead-capture/web-enquiry.js';
import type { Logger } from '../platform/logging/logger.js';
import { auditInternalCall, authorizeInternalCall, type Principal } from './internal-access.js';

export const PUBLIC_ENQUIRIES_PATH = '/public/enquiries';
export const API_ENQUIRIES_PATH = '/internal/v1/enquiries';
export const DEFAULT_LEAD_MAX_BODY_BYTES = 16 * 1024;

const REFUSAL_STATUS: Record<LeadRefusalCode, number> = {
  DISABLED: 404,
  WORKSPACE_NOT_CONFIGURED: 503,
  UNAUTHORIZED: 401,
  BODY_TOO_LARGE: 413,
  UNSUPPORTED_CONTENT_TYPE: 415,
  INVALID_BODY: 400,
  ORIGIN_NOT_ALLOWED: 403,
  SPAM_HONEYPOT: 422,
  RATE_LIMITED_IP: 429,
  RATE_LIMITED_EMAIL: 429,
};

export type LeadCaptureContext = { pool: Pool; logger: Logger; environment: Record<string, string | undefined>; correlationId: string; now?: () => Date };

const positiveNumber = (value: string | undefined, fallback: number) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const readBody = (request: IncomingMessage, maxBytes: number): Promise<Buffer | undefined> =>
  new Promise((resolve, reject) => {
    if (Number(request.headers['content-length'] ?? 0) > maxBytes) {
      resolve(undefined);
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        request.removeAllListeners('data');
        resolve(undefined);
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks)));
    request.on('error', reject);
  });

const header = (request: IncomingMessage, name: string) => {
  const value = request.headers[name];
  return Array.isArray(value) ? value.join(', ') : value;
};

// Spec R-2.2-1: the website form (public, switched off by default) and partner systems (internal
// token) both end up as one crm.lead.captured event, which the worker hands to the CRM app.
// Partner calls (enquiries:write) are audited like every internal API call; the public form is not.
export const handleLeadCaptureRoute = async (request: IncomingMessage, response: ServerResponse, path: string, context: LeadCaptureContext): Promise<boolean> => {
  if (path !== PUBLIC_ENQUIRIES_PATH && path !== API_ENQUIRIES_PATH) {
    return false;
  }
  const outcome: { reply?: PendingReply; principal?: Principal; workspaceId?: string } = {};
  await decideLead(request, path, context, outcome);
  const reply = outcome.reply ?? { status: 500, body: { status: 'refused', code: 'INTERNAL_ERROR' }, headers: {} };
  if (outcome.principal !== undefined && outcome.workspaceId !== undefined) {
    await auditInternalCall({
      pool: context.pool, logger: context.logger, workspaceId: outcome.workspaceId, principal: outcome.principal, correlationId: context.correlationId,
      action: 'enquiries.create', method: request.method ?? 'POST', path, status: reply.status,
      code: typeof reply.body?.code === 'string' ? reply.body.code : null,
      targetId: typeof reply.body?.submissionId === 'string' ? reply.body.submissionId : null,
    });
  }
  response.writeHead(reply.status, { 'x-correlation-id': context.correlationId, ...reply.headers });
  response.end(reply.body === undefined ? undefined : JSON.stringify(reply.body));
  return true;
};

type PendingReply = { status: number; body?: Record<string, unknown>; headers: Record<string, string> };

const decideLead = async (
  request: IncomingMessage,
  path: string,
  { pool, logger, environment, now = () => new Date() }: LeadCaptureContext,
  outcome: { reply?: PendingReply; principal?: Principal; workspaceId?: string },
): Promise<void> => {
  const channel: LeadChannel = path === PUBLIC_ENQUIRIES_PATH ? 'website' : 'api';
  const allowedOrigins = (environment.CTA_WEB_ENQUIRY_ALLOWED_ORIGINS ?? '').split(',').map((origin) => origin.trim().toLowerCase().replace(/\/+$/, '')).filter(Boolean);
  const origin = header(request, 'origin');
  const corsHeaders: Record<string, string> =
    channel === 'website' && origin !== undefined && allowedOrigins.includes(origin.toLowerCase())
      ? { 'access-control-allow-origin': origin, vary: 'Origin' }
      : {};

  const send = (status: number, body: Record<string, unknown>, extra: Record<string, string> = {}) => {
    outcome.reply = { status, body, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...corsHeaders, ...extra } };
  };
  const refuse = (code: LeadRefusalCode, extra: { detail?: string[]; retryAfterSeconds?: number } = {}) =>
    send(REFUSAL_STATUS[code], { status: 'refused', code, ...(extra.detail === undefined ? {} : { detail: extra.detail }) }, extra.retryAfterSeconds === undefined ? {} : { 'retry-after': String(extra.retryAfterSeconds) });

  const enabled = (channel === 'website' ? environment.CTA_WEB_ENQUIRY_ENABLED : environment.CTA_API_ENQUIRY_ENABLED) === 'true';
  if (!enabled) {
    refuse('DISABLED');
    return;
  }

  if (channel === 'website' && request.method === 'OPTIONS') {
    outcome.reply = {
      status: corsHeaders['access-control-allow-origin'] === undefined ? 403 : 204,
      headers: { ...corsHeaders, 'access-control-allow-methods': 'POST', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '600' },
    };
    return;
  }
  if (request.method !== 'POST') {
    send(405, { status: 'refused', code: 'METHOD_NOT_ALLOWED' }, { allow: 'POST' });
    return;
  }

  const workspace = z.uuid().safeParse(channel === 'website' ? environment.CTA_WEB_ENQUIRY_WORKSPACE_ID : header(request, 'x-cta-workspace-id'));
  if (channel === 'api') {
    const access = await authorizeInternalCall(request, { pool, adminToken: environment.CTA_INTERNAL_API_TOKEN, workspaceId: workspace.success ? workspace.data : undefined, now: now(), scope: 'enquiries:write' });
    if (access.principal !== undefined && workspace.success) {
      outcome.principal = access.principal;
      outcome.workspaceId = workspace.data;
    }
    if (!access.ok) {
      if (access.code === 'WORKSPACE_REQUIRED') refuse('WORKSPACE_NOT_CONFIGURED');
      else send(access.code === 'SCOPE_REQUIRED' ? 403 : 401, { status: 'refused', code: access.code });
      return;
    }
  }
  if (!workspace.success) {
    refuse('WORKSPACE_NOT_CONFIGURED');
    return;
  }
  const workspaceId = workspace.data;
  const address =
    channel === 'website'
      ? clientAddress(header(request, 'x-forwarded-for'), request.socket.remoteAddress, Number(environment.CTA_WEB_ENQUIRY_PROXY_HOPS ?? 0) || 0)
      : undefined;
  const refuseAndRecord = async (code: LeadRefusalCode, detail?: string[]) => {
    await recordLeadRefusal(pool, workspaceId, { channel, code, clientAddress: address });
    logger.warn('Enquiry refused', { workspaceId, channel, code });
    refuse(code, detail === undefined ? {} : { detail });
  };

  const rawBody = await readBody(request, positiveNumber(environment.CTA_WEB_ENQUIRY_MAX_BODY_BYTES, DEFAULT_LEAD_MAX_BODY_BYTES));
  if (rawBody === undefined) {
    await refuseAndRecord('BODY_TOO_LARGE');
    (outcome.reply as PendingReply).headers.connection = 'close';
    return;
  }
  if (channel === 'website' && !isOriginAllowed(origin, header(request, 'referer'), allowedOrigins)) {
    await refuseAndRecord('ORIGIN_NOT_ALLOWED');
    return;
  }

  const parsed = parseLeadBody(channel, header(request, 'content-type'), rawBody, environment.CTA_WEB_ENQUIRY_CONSENT_TEXT_VERSION);
  if (!parsed.ok) {
    await refuseAndRecord(parsed.code, parsed.detail);
    return;
  }

  const decision: LeadDecision = await submitLead(pool, workspaceId, {
    submission: parsed.submission,
    clientAddress: address,
    limits: {
      perIpPerHour: positiveNumber(environment.CTA_WEB_ENQUIRY_MAX_PER_IP_PER_HOUR, DEFAULT_LEAD_RATE_LIMITS.perIpPerHour),
      perEmailPerDay: positiveNumber(environment.CTA_WEB_ENQUIRY_MAX_PER_EMAIL_PER_DAY, DEFAULT_LEAD_RATE_LIMITS.perEmailPerDay),
    },
  });

  logger.info('Enquiry submission decided', { workspaceId, channel, outcome: decision.outcome, code: decision.code });
  if (decision.outcome === 'refused') {
    refuse(decision.code, decision.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: decision.retryAfterSeconds });
    return;
  }
  send(decision.outcome === 'accepted' ? 202 : 200, { status: decision.outcome, code: decision.code, submissionId: decision.submissionId });
};
