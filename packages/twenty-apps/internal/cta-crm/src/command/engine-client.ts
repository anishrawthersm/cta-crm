import type { RecipientVerification } from 'src/domain/campaign-audience';
import type { EmailQueueResult } from 'src/domain/sequence.commands';

export type ToolSpec = { name: string; description: string; parameters: Record<string, unknown> };
export type PlanReply =
  | { kind: 'tool_call'; command: string; arguments: Record<string, unknown>; missing: string[] }
  | { kind: 'question'; question: string }
  | { kind: 'not_supported'; reply: string };
export type AiOutcome<TOutput> = { status: 'ok'; output: TOutput; runId: string; model: string; promptVersion: string } | { status: 'unavailable'; reason: string };
export type DocumentReading = { documentType: string; summary: string; fields: Record<string, string | number | null>; confidence: number };
export type Attachment = { mediaType: string; dataBase64: string; fileName?: string };

// The twenty-cta internal API: AI planning and document reading through the budgeted gateway,
// the send queue (every dispatch gate applies there) and suppressions.
export type EngineClient = {
  planCommand(text: string, tools: ToolSpec[], conversation: { role: 'owner' | 'crm'; text: string }[]): Promise<AiOutcome<PlanReply>>;
  readDocument(attachments: Attachment[], hint: string | undefined): Promise<AiOutcome<DocumentReading>>;
  queueEmail(message: { logicalSendId: string; to: string; subject: string; text: string; purpose: 'service' | 'marketing' | 'transactional'; recipientVerification?: RecipientVerification }): Promise<EmailQueueResult>;
  suppress(email: string, actor: string, reason?: string): Promise<{ ok: boolean; reason?: string }>;
  aiSpend(): Promise<{ ok: true; spentUsd: number; limitUsd: number | null } | { ok: false; reason: string }>;
  health(): Promise<{ ok: true; report: EngineHealth } | { ok: false; reason: string }>;
};

export type EngineHealth = {
  outboundEmailEnabled: boolean;
  testRecipientDomains: string[];
  aiEnabled: boolean;
  payloadEncryption: boolean;
  adapters: string[];
  connections: { adapterKey: string; state: string; count: number }[];
  deliveries: Record<string, number>;
  receipts: Record<string, number>;
};

export const createEngineClient = (environment: Record<string, string | undefined> = process.env, fetchImpl: typeof fetch = fetch): EngineClient => {
  const baseUrl = environment.CTA_INTERNAL_API_URL?.replace(/\/$/, '');
  const token = environment.CTA_INTERNAL_API_TOKEN;
  const workspaceId = environment.CTA_INTERNAL_WORKSPACE_ID;
  const aiOn = environment.CTA_COMMAND_AI_ENABLED !== 'false';
  const configured = Boolean(baseUrl && token && workspaceId);

  const call = async (path: string, init: { method: string; body?: unknown; timeoutMs?: number }) => {
    const response = await fetchImpl(`${baseUrl}${path}`, {
      method: init.method,
      headers: { authorization: `Bearer ${token}`, 'x-cta-workspace-id': String(workspaceId), 'content-type': 'application/json' },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      signal: AbortSignal.timeout(init.timeoutMs ?? 20_000),
    });
    return { status: response.status, body: (await response.json().catch(() => ({}))) as Record<string, unknown> };
  };

  const runAi = async <TOutput>(path: string, body: unknown, timeoutMs: number): Promise<AiOutcome<TOutput>> => {
    if (!configured || !aiOn) return { status: 'unavailable', reason: 'ai_not_configured' };
    try {
      const { body: result } = await call(path, { method: 'POST', body, timeoutMs });
      return result.status === 'ok'
        ? { status: 'ok', output: result.output as TOutput, runId: String(result.runId), model: String(result.model), promptVersion: String(result.promptVersion) }
        : { status: 'unavailable', reason: String(result.reason ?? result.status ?? 'ai_failed') };
    } catch {
      return { status: 'unavailable', reason: 'engine_unreachable' };
    }
  };

  return {
    planCommand: (text, tools, conversation) => runAi('/internal/v1/ai/command-plan', { text, tools, conversation }, 30_000),
    readDocument: (attachments, hint) => runAi('/internal/v1/ai/document-extract', { attachments: attachments.map(({ mediaType, dataBase64 }) => ({ mediaType, dataBase64 })), ...(hint ? { hint } : {}) }, 60_000),
    queueEmail: async (message) => {
      const connectionId = environment.CTA_SEQUENCE_SENDER_CONNECTION_ID;
      if (!configured || !connectionId) return { status: 'unavailable', reason: 'send_gateway_not_configured' };
      try {
        const { status, body } = await call('/internal/v1/messages', { method: 'POST', body: { ...message, connectionId } });
        return status < 300 && typeof body.operationId === 'string' ? { status: 'queued', operationId: body.operationId } : { status: 'unavailable', reason: `gateway_http_${status}` };
      } catch {
        return { status: 'unavailable', reason: 'gateway_unreachable' };
      }
    },
    suppress: async (email, actor, reason) => {
      if (!configured) return { ok: false, reason: 'send_gateway_not_configured' };
      try {
        const { status } = await call('/internal/v1/suppressions', { method: 'POST', body: { email, actor, ...(reason ? { reason } : {}) } });
        return status < 300 ? { ok: true } : { ok: false, reason: `gateway_http_${status}` };
      } catch {
        return { ok: false, reason: 'gateway_unreachable' };
      }
    },
    health: async () => {
      if (!configured) return { ok: false, reason: 'engine_not_configured' };
      try {
        const { status, body } = await call('/internal/v1/health', { method: 'GET', timeoutMs: 8_000 });
        return status < 300 ? { ok: true, report: body as unknown as EngineHealth } : { ok: false, reason: `engine_http_${status}` };
      } catch {
        return { ok: false, reason: 'engine_unreachable' };
      }
    },
    aiSpend: async () => {
      if (!configured) return { ok: false, reason: 'ai_not_configured' };
      try {
        const { status, body } = await call('/internal/v1/ai/spend', { method: 'GET' });
        return status < 300 ? { ok: true, spentUsd: Number(body.spentUsd ?? 0), limitUsd: body.limitUsd === null || body.limitUsd === undefined ? null : Number(body.limitUsd) } : { ok: false, reason: `gateway_http_${status}` };
      } catch {
        return { ok: false, reason: 'gateway_unreachable' };
      }
    },
  };
};
