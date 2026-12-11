import type { EmailQueueResult, SequencePorts } from 'src/domain/sequence.commands';

// Queues through the twenty-cta internal API; every send gate (switches, consent, suppression,
// daily cap) is applied there at dispatch, never here.
export const createCtaEmailQueue = (
  environment: Record<string, string | undefined> = process.env,
  fetchImpl: typeof fetch = fetch,
  connectionVariable: 'CTA_SEQUENCE_SENDER_CONNECTION_ID' | 'CTA_DIGEST_SENDER_CONNECTION_ID' = 'CTA_SEQUENCE_SENDER_CONNECTION_ID',
): SequencePorts['queueEmail'] => {
  const baseUrl = environment.CTA_INTERNAL_API_URL;
  const token = environment.CTA_INTERNAL_API_TOKEN;
  const workspaceId = environment.CTA_INTERNAL_WORKSPACE_ID;
  const connectionId = environment[connectionVariable];

  return async (message): Promise<EmailQueueResult> => {
    if (!baseUrl || !token || !workspaceId || !connectionId) return { status: 'unavailable', reason: 'send_gateway_not_configured' };

    try {
      const response = await fetchImpl(`${baseUrl.replace(/\/$/, '')}/internal/v1/messages`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'x-cta-workspace-id': workspaceId },
        body: JSON.stringify({ ...message, connectionId, ...(message.purpose === 'marketing' ? { listId: 'sequences' } : {}) }),
        signal: AbortSignal.timeout(10_000),
      });
      const body = (await response.json()) as { operationId?: string };
      return response.ok && typeof body.operationId === 'string' ? { status: 'queued', operationId: body.operationId } : { status: 'unavailable', reason: `gateway_http_${response.status}` };
    } catch {
      return { status: 'unavailable', reason: 'gateway_unreachable' };
    }
  };
};
