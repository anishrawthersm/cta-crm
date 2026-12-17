import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

import type { Pool } from 'pg';
import { z } from 'zod';

import { isAcceptingInboundTraffic } from '../contracts/connection-state.js';
import type { AdapterRegistry } from '../connectors/adapter-registry.js';
import { loadSyncConnection, resolveIngressConnection } from '../platform/connections/connection-store.js';
import { resolveCredentialReference } from '../platform/credentials/credential-reference.js';
import { getPendingMigrations } from '../platform/database/migrate.js';
import {
  createProblemDetails,
  PROBLEM_CONTENT_TYPE,
  type ProblemCode,
} from '../platform/http/problem-details.js';
import { persistInboundReceipt } from '../platform/inbound/receipt-store.js';
import { processPayloadCipher, type PayloadCipher } from '../platform/crypto/payload-cipher.js';
import type { Logger } from '../platform/logging/logger.js';
import type { AiGateway } from '../ai/ai-gateway.js';
import { handleInternalApiRoute } from './internal-api-routes.js';
import { handleLeadCaptureRoute } from './lead-capture-routes.js';
import { handlePreferenceRoute } from './preference-routes.js';

export const DEFAULT_MAX_WEBHOOK_BYTES = 1024 * 1024;

const WEBHOOK_PATH_PATTERN = /^\/ingress\/v1\/connections\/([^/]+)\/webhook$/;

export type IngressServerOptions = {
  pool: Pool;
  adapterRegistry: AdapterRegistry;
  logger: Logger;
  maxWebhookBytes?: number;
  environment?: Record<string, string | undefined>;
  payloadCipher?: PayloadCipher | undefined;
  aiGateway?: AiGateway | undefined;
};

class PayloadTooLargeError extends Error {}

const readRawBody = (request: IncomingMessage, maxBytes: number): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const declaredLength = Number(request.headers['content-length'] ?? 0);

    if (declaredLength > maxBytes) {
      reject(new PayloadTooLargeError());
      return;
    }

    const chunks: Buffer[] = [];
    let totalBytes = 0;

    request.on('data', (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes > maxBytes) {
        request.removeAllListeners('data');
        reject(new PayloadTooLargeError());
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks)));
    request.on('error', reject);
  });

const sendJson = (
  response: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
) => {
  response.writeHead(status, { 'content-type': 'application/json', ...headers });
  response.end(JSON.stringify(body));
};

const sendProblem = (
  response: ServerResponse,
  code: ProblemCode,
  correlationId: string,
  headers: Record<string, string> = {},
) => {
  const problem = createProblemDetails(code, correlationId);

  response.writeHead(problem.status, {
    'content-type': PROBLEM_CONTENT_TYPE,
    'x-correlation-id': correlationId,
    ...headers,
  });
  response.end(JSON.stringify(problem));
};

const flattenHeaders = (request: IncomingMessage): Record<string, string | undefined> =>
  Object.fromEntries(
    Object.entries(request.headers).map(([name, value]) => [
      name.toLowerCase(),
      Array.isArray(value) ? value.join(', ') : value,
    ]),
  );

const parseQuery = (url: string | undefined): Record<string, string> =>
  Object.fromEntries(new URL(url ?? '/', 'http://ingress.local').searchParams.entries());

const isCorrelationId = (value: string | undefined): value is string =>
  value !== undefined && /^[A-Za-z0-9._-]{1,128}$/.test(value);

// Provider callback entry point (spec §4 apps/ingress, §5.1 webhook intake). It verifies and
// persists only; normalization runs in the worker so acknowledgement stays fast.
export const createIngressServer = ({
  pool,
  adapterRegistry,
  logger,
  maxWebhookBytes = DEFAULT_MAX_WEBHOOK_BYTES,
  environment = process.env,
  payloadCipher = processPayloadCipher(),
  aiGateway,
}: IngressServerOptions): Server => {
  const handleWebhook = async (
    request: IncomingMessage,
    response: ServerResponse,
    connectionId: string,
    correlationId: string,
  ) => {
    const requestLogger = logger.child({ correlationId, connectionId });

    if (!z.uuid().safeParse(connectionId).success) {
      sendProblem(response, 'CONNECTION_NOT_FOUND', correlationId);
      return;
    }

    let rawBody: Buffer;
    try {
      rawBody = await readRawBody(request, maxWebhookBytes);
    } catch (error) {
      if (error instanceof PayloadTooLargeError) {
        requestLogger.warn('Webhook rejected: payload too large');
        sendProblem(response, 'PAYLOAD_TOO_LARGE', correlationId, { connection: 'close' });
        return;
      }
      throw error;
    }

    const connection = await resolveIngressConnection(pool, connectionId);

    if (
      connection === undefined ||
      connection.state === 'disconnected' ||
      !adapterRegistry.has(connection.adapterKey)
    ) {
      sendProblem(response, 'CONNECTION_NOT_FOUND', correlationId);
      return;
    }

    if (!isAcceptingInboundTraffic(connection.state)) {
      sendProblem(response, 'CONNECTION_PAUSED', correlationId, { 'retry-after': '300' });
      return;
    }

    const adapter = adapterRegistry.get(connection.adapterKey);
    const receivedAt = new Date();
    let webhookSecret: string | undefined;

    if (connection.webhookSecretRef !== null) {
      try {
        webhookSecret = resolveCredentialReference(connection.webhookSecretRef, environment);
      } catch {
        requestLogger.error('Webhook secret reference could not be resolved', {
          workspaceId: connection.workspaceId,
        });
      }
    }

    const acceptance = await adapter.acceptWebhook({
      connection: {
        connectionId,
        workspaceId: connection.workspaceId,
        adapterKey: connection.adapterKey,
      },
      webhookSecret,
      headers: flattenHeaders(request),
      query: parseQuery(request.url),
      settings: (await loadSyncConnection(pool, connection.workspaceId, connectionId))?.settings ?? {},
      rawBody,
      receivedAt,
    });

    if (acceptance.outcome === 'rejected') {
      requestLogger.warn('Webhook rejected', {
        workspaceId: connection.workspaceId,
        reason: acceptance.reason,
      });
      sendProblem(response, 'WEBHOOK_REJECTED', correlationId);
      return;
    }

    const receipt = await persistInboundReceipt(pool, {
      workspaceId: connection.workspaceId,
      connectionId,
      dedupeKey: acceptance.dedupeKey,
      dedupeBasis: acceptance.dedupeBasis,
      providerEventType: acceptance.providerEventType,
      providerTime: acceptance.providerTime,
      receivedAt,
      contentType: request.headers['content-type'],
      rawBody,
    }, payloadCipher);

    requestLogger.info('Webhook receipt persisted', {
      workspaceId: connection.workspaceId,
      receiptId: receipt.receiptId,
      outcome: receipt.outcome,
    });
    if (adapter.acknowledgement !== undefined) {
      response.writeHead(200, { 'content-type': adapter.acknowledgement.contentType, 'x-correlation-id': correlationId });
      response.end(adapter.acknowledgement.body);
      return;
    }
    sendJson(
      response,
      receipt.outcome === 'accepted' ? 202 : 200,
      { status: receipt.outcome, receiptId: receipt.receiptId },
      { 'x-correlation-id': correlationId },
    );
  };

  const handleSubscriptionChallenge = async (
    request: IncomingMessage,
    response: ServerResponse,
    connectionId: string,
    correlationId: string,
  ) => {
    const connection = z.uuid().safeParse(connectionId).success ? await resolveIngressConnection(pool, connectionId) : undefined;
    const adapter = connection !== undefined && adapterRegistry.has(connection.adapterKey) ? adapterRegistry.get(connection.adapterKey) : undefined;

    if (connection === undefined || connection.state === 'disconnected' || adapter?.verifySubscription === undefined) {
      sendProblem(response, adapter === undefined || connection === undefined ? 'CONNECTION_NOT_FOUND' : 'METHOD_NOT_ALLOWED', correlationId);
      return;
    }

    const settings = (await loadSyncConnection(pool, connection.workspaceId, connectionId))?.settings ?? {};
    const verifyTokenRef = typeof settings.verifyTokenRef === 'string' ? settings.verifyTokenRef : undefined;
    let verifyToken: string | undefined;

    try {
      verifyToken = verifyTokenRef === undefined ? undefined : resolveCredentialReference(verifyTokenRef, environment);
    } catch {
      logger.error('Verify token reference could not be resolved', { correlationId, connectionId });
    }

    const result = await adapter.verifySubscription({
      connection: { connectionId, workspaceId: connection.workspaceId, adapterKey: connection.adapterKey },
      query: parseQuery(request.url),
      verifyToken,
      settings,
    });

    logger.info('Subscription challenge answered', { correlationId, connectionId, status: result.status });
    response.writeHead(result.status, { 'content-type': 'text/plain' });
    response.end(result.body);
  };

  const handleReadiness = async (response: ServerResponse, correlationId: string) => {
    try {
      const pendingMigrations = await getPendingMigrations(pool);

      if (pendingMigrations.length > 0) {
        sendJson(response, 503, { status: 'not_ready', pendingMigrations });
        return;
      }
      sendJson(response, 200, { status: 'ready' });
    } catch (error) {
      logger.error('Readiness check failed', { correlationId, error });
      sendJson(response, 503, { status: 'not_ready', reason: 'database_unreachable' });
    }
  };

  return createServer((request, response) => {
    const forwardedCorrelationId = request.headers['x-correlation-id'];
    const correlationId = isCorrelationId(
      typeof forwardedCorrelationId === 'string' ? forwardedCorrelationId : undefined,
    )
      ? (forwardedCorrelationId as string)
      : randomUUID();
    const path = (request.url ?? '/').split('?')[0] ?? '/';

    const route = async () => {
      if (path === '/healthz') {
        sendJson(response, 200, { status: 'ok' });
        return;
      }
      if (path === '/readyz') {
        await handleReadiness(response, correlationId);
        return;
      }

      if (await handlePreferenceRoute(request, response, path, { pool, cipher: payloadCipher, logger })) {
        return;
      }
      if (await handleLeadCaptureRoute(request, response, path, { pool, logger, environment, correlationId })) {
        return;
      }
      if (await handleInternalApiRoute(request, response, path, { pool, logger, token: environment.CTA_INTERNAL_API_TOKEN, correlationId, aiGateway, environment, adapterKeys: adapterRegistry.list().map((adapter) => adapter.manifest.adapterKey) })) {
        return;
      }

      const webhookMatch = WEBHOOK_PATH_PATTERN.exec(path);

      if (webhookMatch !== null) {
        if (request.method === 'GET') {
          await handleSubscriptionChallenge(request, response, webhookMatch[1] as string, correlationId);
          return;
        }
        if (request.method !== 'POST') {
          sendProblem(response, 'METHOD_NOT_ALLOWED', correlationId, { allow: 'GET, POST' });
          return;
        }
        await handleWebhook(request, response, webhookMatch[1] as string, correlationId);
        return;
      }

      sendProblem(response, 'NOT_FOUND', correlationId);
    };

    route().catch((error: unknown) => {
      logger.error('Ingress request failed', { correlationId, path, error });
      if (!response.headersSent) {
        sendProblem(response, 'INTERNAL_ERROR', correlationId);
      } else {
        response.end();
      }
    });
  });
};
