import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

import type { Pool } from 'pg';
import { z } from 'zod';

import { enqueueEmail, getDeliveryAttempt } from '../outbound/email/email-dispatch.service.js';
import type { Logger } from '../platform/logging/logger.js';

const MESSAGES_PATH = '/internal/v1/messages';
const ATTEMPT_PATH = /^\/internal\/v1\/delivery-attempts\/([0-9a-f-]{36})$/;
const MAX_BODY_BYTES = 256 * 1024;

const sendJson = (response: ServerResponse, status: number, body: unknown) => {
  response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  response.end(JSON.stringify(body));
};

const readJson = (request: IncomingMessage): Promise<unknown> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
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

const isAuthorized = (request: IncomingMessage, token: string | undefined) => {
  const provided = Buffer.from((request.headers.authorization ?? '').replace(/^Bearer /, ''));
  const expected = Buffer.from(token ?? '');
  return expected.length >= 32 && provided.length === expected.length && timingSafeEqual(provided, expected);
};

export type InternalApiContext = { pool: Pool; logger: Logger; token: string | undefined };

// Spec §12.2 "POST /messages returns an operation ID and an inspectable status resource". Used by
// the CTA app inside the same deployment; a queued send still passes every dispatch gate later.
export const handleInternalApiRoute = async (request: IncomingMessage, response: ServerResponse, path: string, { pool, logger, token }: InternalApiContext): Promise<boolean> => {
  const attemptMatch = ATTEMPT_PATH.exec(path);

  if (path !== MESSAGES_PATH && attemptMatch === null) {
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

  sendJson(response, 405, { code: 'METHOD_NOT_ALLOWED' });
  return true;
};
