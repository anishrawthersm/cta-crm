import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

import type { Pool } from 'pg';

import { writeAuditEntry } from '../platform/audit/api-audit.store.js';
import type { Logger } from '../platform/logging/logger.js';
import { ADMIN_PRINCIPAL, hasScope, keyHashMatches, keyStatus, parseServiceKey, type ServiceKeyScope } from '../platform/service-keys/service-key.js';
import { findServiceKey, markServiceKeyUsed } from '../platform/service-keys/service-key.store.js';

// Stable codes for every internal API refusal (spec R-4-8); clients branch on code, not on text.
export const INTERNAL_ERRORS = {
  UNAUTHORIZED: { status: 401, title: 'Missing or unknown credentials' },
  KEY_EXPIRED: { status: 401, title: 'Service key expired' },
  KEY_REVOKED: { status: 401, title: 'Service key revoked' },
  SCOPE_REQUIRED: { status: 403, title: 'Service key lacks the scope for this call' },
  WORKSPACE_REQUIRED: { status: 400, title: 'x-cta-workspace-id header missing or not a UUID' },
  NOT_FOUND: { status: 404, title: 'Resource not found' },
  METHOD_NOT_ALLOWED: { status: 405, title: 'Method not allowed' },
  VERSION_REQUIRED: { status: 428, title: 'Send If-Match with the version you last read' },
  VERSION_CONFLICT: { status: 409, title: 'The record changed since you read it' },
  NAME_TAKEN: { status: 409, title: 'Name already in use' },
  INVALID_MESSAGE: { status: 400, title: 'Message request is not valid' },
  INVALID_VERIFICATIONS: { status: 400, title: 'Verification request is not valid' },
  INVALID_SUPPRESSION: { status: 400, title: 'Suppression request is not valid' },
  INVALID_COMMAND_PLAN_REQUEST: { status: 400, title: 'Command plan request is not valid' },
  INVALID_DOCUMENT_REQUEST: { status: 400, title: 'Document request is not valid' },
  INVALID_WEBHOOK_SUBSCRIPTION: { status: 400, title: 'Webhook subscription request is not valid' },
  INVALID_AUDIT_QUERY: { status: 400, title: 'Audit query is not valid' },
  INVALID_CONTROL: { status: 400, title: 'Pause or resume request is not valid' },
  INVALID_SETTINGS_CHANGE: { status: 400, title: 'Settings change is not valid' },
  PREVIEW_EXPIRED: { status: 410, title: 'Settings preview expired; preview the change again' },
  PREVIEW_USED: { status: 409, title: 'Settings preview was already published' },
  INTERNAL_ERROR: { status: 500, title: 'Internal error' },
} as const;

export type InternalErrorCode = keyof typeof INTERNAL_ERRORS;

export const internalProblem = (code: InternalErrorCode, correlationId: string, detail?: string | string[], extra: Record<string, unknown> = {}) => ({
  type: `urn:cta:problem:${code.toLowerCase()}`,
  title: INTERNAL_ERRORS[code].title,
  status: INTERNAL_ERRORS[code].status,
  code,
  ...(detail === undefined ? {} : { detail }),
  ...extra,
  correlationId,
});

export type Principal = { name: string; keyId: string | null; scopes: readonly string[] | 'all' };

export type AccessDecision =
  | { ok: true; principal: Principal }
  | { ok: false; code: 'UNAUTHORIZED' | 'KEY_EXPIRED' | 'KEY_REVOKED' | 'SCOPE_REQUIRED' | 'WORKSPACE_REQUIRED'; principal?: Principal };

const bearer = (request: IncomingMessage) => (request.headers.authorization ?? '').replace(/^Bearer /, '');

export const isAuthorized = (request: IncomingMessage, token: string | undefined) => {
  const provided = Buffer.from(bearer(request));
  const expected = Buffer.from(token ?? '');
  return expected.length >= 32 && provided.length === expected.length && timingSafeEqual(provided, expected);
};

// The shared CTA_INTERNAL_API_TOKEN stays an all-scopes admin key so nothing deployed breaks;
// agents get scoped keys bound to one workspace (docs/cta/guides/agent-keys.md).
export const authenticateInternalCall = async (
  request: IncomingMessage,
  { pool, adminToken, workspaceId, now }: { pool: Pool; adminToken: string | undefined; workspaceId: string | undefined; now: Date },
): Promise<AccessDecision> => {
  if (isAuthorized(request, adminToken)) {
    return workspaceId === undefined ? { ok: false, code: 'WORKSPACE_REQUIRED' } : { ok: true, principal: { name: ADMIN_PRINCIPAL, keyId: null, scopes: 'all' } };
  }
  const presented = bearer(request);
  const parsed = parseServiceKey(presented);
  if (parsed === undefined) return { ok: false, code: 'UNAUTHORIZED' };
  if (workspaceId === undefined) return { ok: false, code: 'WORKSPACE_REQUIRED' };

  const stored = await findServiceKey(pool, workspaceId, parsed.id);
  if (stored === undefined || !keyHashMatches(presented, stored.keyHash)) return { ok: false, code: 'UNAUTHORIZED' };

  const principal: Principal = { name: stored.name, keyId: stored.id, scopes: stored.scopes };
  const status = keyStatus(stored, now);
  if (status === 'revoked') return { ok: false, code: 'KEY_REVOKED', principal };
  if (status === 'expired') return { ok: false, code: 'KEY_EXPIRED', principal };
  await markServiceKeyUsed(pool, workspaceId, stored.id, now);
  return { ok: true, principal };
};

export const principalHasScope = (principal: Principal, scope: ServiceKeyScope) => principal.scopes === 'all' || hasScope(principal.scopes, scope);

export const authorizeInternalCall = async (
  request: IncomingMessage,
  options: { pool: Pool; adminToken: string | undefined; workspaceId: string | undefined; now: Date; scope: ServiceKeyScope },
): Promise<AccessDecision> => {
  const decision = await authenticateInternalCall(request, options);
  if (!decision.ok || principalHasScope(decision.principal, options.scope)) return decision;
  return { ok: false, code: 'SCOPE_REQUIRED', principal: decision.principal };
};

export type AuditedCall = {
  pool: Pool;
  logger: Logger;
  workspaceId: string;
  principal: Principal;
  correlationId: string;
  action: string;
  method: string;
  path: string;
  targetId?: string | null;
  status: number;
  code?: string | null;
};

// An audit failure is logged, never turned into a failed call after the work is done.
export const auditInternalCall = async ({ pool, logger, workspaceId, principal, correlationId, action, method, path, targetId = null, status, code = null }: AuditedCall) => {
  try {
    await writeAuditEntry(pool, workspaceId, { correlationId, principal: principal.name, keyId: principal.keyId, action, method, path, targetId, status, code });
  } catch (error) {
    logger.error('Internal API audit write failed', { correlationId, workspaceId, action, error });
  }
};
