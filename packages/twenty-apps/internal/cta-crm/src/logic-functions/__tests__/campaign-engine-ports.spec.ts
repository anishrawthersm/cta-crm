import { describe, expect, it } from 'vitest';

import { createCampaignEnginePorts } from '../campaign-engine-ports';

const ENV = { CTA_INTERNAL_API_URL: 'http://cta-ingress.test/', CTA_INTERNAL_API_TOKEN: 't'.repeat(40), CTA_INTERNAL_WORKSPACE_ID: '11111111-1111-4111-8111-111111111111' };

describe('campaign engine ports', () => {
  it('queues through the send gateway with the campaign, list and verification evidence', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify(url.endsWith('/report') ? { campaignId: 'c1', opensMeasured: false } : { operationId: 'op-1' }), { status: url.endsWith('/report') ? 200 : 202 });
    }) as unknown as typeof fetch;
    const ports = createCampaignEnginePorts(ENV, fetchImpl);
    const message = { logicalSendId: 'campaign:c1:p1', to: 'b1@example.com', subject: 'Prices', text: 'Hello', purpose: 'marketing' as const, connectionId: 'esp-1', listId: 'de-nutra', campaignId: 'c1', recipientVerification: { status: 'valid' as const, guessed: false } };

    expect(await ports.queueEmail(message)).toEqual({ status: 'queued', operationId: 'op-1' });
    expect(calls[0]?.url).toBe('http://cta-ingress.test/internal/v1/messages');
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual(message);
    expect(await ports.report('c1')).toEqual({ ok: true, report: { campaignId: 'c1', opensMeasured: false } });
    expect(calls[1]?.url).toBe('http://cta-ingress.test/internal/v1/campaigns/c1/report');
  });

  it('reports an unconfigured gateway instead of sending anything', async () => {
    const ports = createCampaignEnginePorts({}, (async () => {
      throw new Error('must not be called');
    }) as unknown as typeof fetch);
    expect(await ports.queueEmail({ logicalSendId: 'x', to: 'b1@example.com', subject: 's', text: 't', purpose: 'marketing', connectionId: 'esp-1', listId: 'l' })).toEqual({ status: 'unavailable', reason: 'send_gateway_not_configured' });
    expect(await ports.report('c1')).toEqual({ ok: false, reason: 'send_gateway_not_configured' });
  });
});
