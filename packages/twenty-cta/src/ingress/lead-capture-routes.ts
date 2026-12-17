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
import { isAuthorized } from './internal-api-routes.js';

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

export type LeadCaptureContext = { pool: Pool; logger: Logger; environment: Record<string, string | undefined> };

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
export const handleLeadCaptureRoute = async (request: IncomingMessage, response: ServerResponse, path: string, { pool, logger, environment }: LeadCaptureContext): Promise<boolean> => {
  if (path !== PUBLIC_ENQUIRIES_PATH && path !== API_ENQUIRIES_PATH) {
    return false;
  }
  const channel: LeadChannel = path === PUBLIC_ENQUIRIES_PATH ? 'website' : 'api';
  const allowedOrigins = (environment.CTA_WEB_ENQUIRY_ALLOWED_ORIGINS ?? '').split(',').map((origin) => origin.trim().toLowerCase().replace(/\/+$/, '')).filter(Boolean);
  const origin = header(request, 'origin');
  const corsHeaders: Record<string, string> =
    channel === 'website' && origin !== undefined && allowedOrigins.includes(origin.toLowerCase())
      ? { 'access-control-allow-origin': origin, vary: 'Origin' }
      : {};

  const send = (status: number, body: Record<string, unknown>, extra: Record<string, string> = {}) => {
    response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...corsHeaders, ...extra });
    response.end(JSON.stringify(body));
  };
  const refuse = (code: LeadRefusalCode, extra: { detail?: string[]; retryAfterSeconds?: number } = {}) =>
    send(REFUSAL_STATUS[code], { status: 'refused', code, ...(extra.detail === undefined ? {} : { detail: extra.detail }) }, extra.retryAfterSeconds === undefined ? {} : { 'retry-after': String(extra.retryAfterSeconds) });

  const enabled = (channel === 'website' ? environment.CTA_WEB_ENQUIRY_ENABLED : environment.CTA_API_ENQUIRY_ENABLED) === 'true';
  if (!enabled) {
    refuse('DISABLED');
    return true;
  }

  if (channel === 'website' && request.method === 'OPTIONS') {
    response.writeHead(corsHeaders['access-control-allow-origin'] === undefined ? 403 : 204, {
      ...corsHeaders,
      'access-control-allow-methods': 'POST',
      'access-control-allow-headers': 'content-type',
      'access-control-max-age': '600',
    });
    response.end();
    return true;
  }
  if (request.method !== 'POST') {
    send(405, { status: 'refused', code: 'METHOD_NOT_ALLOWED' }, { allow: 'POST' });
    return true;
  }

  if (channel === 'api' && !isAuthorized(request, environment.CTA_INTERNAL_API_TOKEN)) {
    refuse('UNAUTHORIZED');
    return true;
  }
  const workspace = z.uuid().safeParse(channel === 'website' ? environment.CTA_WEB_ENQUIRY_WORKSPACE_ID : header(request, 'x-cta-workspace-id'));
  if (!workspace.success) {
    refuse('WORKSPACE_NOT_CONFIGURED');
    return true;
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
    response.setHeader('connection', 'close');
    await refuseAndRecord('BODY_TOO_LARGE');
    return true;
  }
  if (channel === 'website' && !isOriginAllowed(origin, header(request, 'referer'), allowedOrigins)) {
    await refuseAndRecord('ORIGIN_NOT_ALLOWED');
    return true;
  }

  const parsed = parseLeadBody(channel, header(request, 'content-type'), rawBody, environment.CTA_WEB_ENQUIRY_CONSENT_TEXT_VERSION);
  if (!parsed.ok) {
    await refuseAndRecord(parsed.code, parsed.detail);
    return true;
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
    return true;
  }
  send(decision.outcome === 'accepted' ? 202 : 200, { status: decision.outcome, code: decision.code, submissionId: decision.submissionId });
  return true;
};
