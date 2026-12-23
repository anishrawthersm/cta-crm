import { createHmac } from 'node:crypto';

import type { RoutePayload } from 'twenty-sdk/define';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { WHATSAPP_IDS } from 'src/constants/universal-identifiers';
import { receiveWhatsappWebhook } from 'src/logic-functions/whatsapp-receive-webhook.logic-function';

import type { WebhookPayload } from '../webhook-payload';

const { getValue } = vi.hoisted(() => ({ getValue: vi.fn() }));
vi.mock('twenty-sdk/logic-function', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  kv: { get: getValue },
}));

const body: WebhookPayload = { entry: [{ changes: [{ value: { metadata: { phone_number_id: '1055' } } }] }] };
const rawBody = JSON.stringify(body);

const request = (method: string, overrides: Partial<RoutePayload<WebhookPayload>> = {}): RoutePayload<WebhookPayload> => ({
  headers: { 'x-hub-signature-256': `sha256=${createHmac('sha256', 'app-secret').update(rawBody).digest('hex')}` },
  queryStringParameters: {},
  pathParameters: {},
  body,
  rawBody,
  isBase64Encoded: false,
  requestContext: { http: { method, path: '/' } },
  userWorkspaceId: null,
  ...overrides,
});
const handshake = (token: string) => request('GET', { queryStringParameters: { 'hub.mode': 'subscribe', 'hub.verify_token': token, 'hub.challenge': '12345' } });

describe('receiveWhatsappWebhook', () => {
  beforeEach(() => {
    getValue.mockResolvedValue('workspace');
    vi.stubEnv('CTA_WHATSAPP_APP_SECRET', 'app-secret');
    vi.stubEnv('CTA_WHATSAPP_VERIFY_TOKEN', 'verify-me');
    vi.stubEnv('CTA_WHATSAPP_PHONE_NUMBER_ID', '1055');
  });

  it('answers the Meta handshake with the challenge', async () => {
    expect(await receiveWhatsappWebhook(handshake('verify-me'))).toMatchObject({ status: 200, body: '12345' });
  });

  it('refuses a handshake with a wrong or unset token', async () => {
    expect(await receiveWhatsappWebhook(handshake('guess'))).toMatchObject({ status: 403 });
    vi.stubEnv('CTA_WHATSAPP_VERIFY_TOKEN', '');
    expect(await receiveWhatsappWebhook(handshake(''))).toMatchObject({ status: 403 });
  });

  it('hands a signed message to the workspace that connected the number', async () => {
    expect(await receiveWhatsappWebhook(request('POST'))).toEqual({
      workspaceId: 'workspace',
      targetLogicFunctionUniversalIdentifier: WHATSAPP_IDS.processWebhook,
      payload: body,
    });
  });

  it('refuses a changed body, a missing signature and an unset secret', async () => {
    expect(await receiveWhatsappWebhook(request('POST', { rawBody: `${rawBody} ` }))).toMatchObject({ status: 401 });
    expect(await receiveWhatsappWebhook(request('POST', { headers: {} }))).toMatchObject({ status: 401 });
    vi.stubEnv('CTA_WHATSAPP_APP_SECRET', '');
    expect(await receiveWhatsappWebhook(request('POST'))).toMatchObject({ status: 401 });
  });
});
