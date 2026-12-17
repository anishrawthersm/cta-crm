import type { CampaignPorts, CampaignReport } from 'src/domain/email-campaigns';

// Campaign sends and reports through the twenty-cta internal API. The engine applies every
// send gate (switches, consent, suppression, verification, the daily cap) at dispatch.
export const createCampaignEnginePorts = (environment: Record<string, string | undefined> = process.env, fetchImpl: typeof fetch = fetch): CampaignPorts => {
  const baseUrl = environment.CTA_INTERNAL_API_URL?.replace(/\/$/, '');
  const token = environment.CTA_INTERNAL_API_TOKEN;
  const workspaceId = environment.CTA_INTERNAL_WORKSPACE_ID;
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'x-cta-workspace-id': String(workspaceId) };
  const configured = Boolean(baseUrl && token && workspaceId);

  return {
    queueEmail: async (message) => {
      if (!configured) return { status: 'unavailable', reason: 'send_gateway_not_configured' };
      try {
        const response = await fetchImpl(`${baseUrl}/internal/v1/messages`, { method: 'POST', headers, body: JSON.stringify(message), signal: AbortSignal.timeout(10_000) });
        const body = (await response.json().catch(() => ({}))) as { operationId?: string };
        return response.ok && typeof body.operationId === 'string' ? { status: 'queued', operationId: body.operationId } : { status: 'unavailable', reason: `gateway_http_${response.status}` };
      } catch {
        return { status: 'unavailable', reason: 'gateway_unreachable' };
      }
    },
    report: async (campaignId) => {
      if (!configured) return { ok: false, reason: 'send_gateway_not_configured' };
      try {
        const response = await fetchImpl(`${baseUrl}/internal/v1/campaigns/${encodeURIComponent(campaignId)}/report`, { method: 'GET', headers, signal: AbortSignal.timeout(10_000) });
        return response.ok ? { ok: true, report: (await response.json()) as CampaignReport } : { ok: false, reason: `gateway_http_${response.status}` };
      } catch {
        return { ok: false, reason: 'gateway_unreachable' };
      }
    },
  };
};
