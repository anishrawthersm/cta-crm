import { defineLogicFunction, type RoutePayload } from 'twenty-sdk/define';
import { kv, Response, type ServerRouteResolverResult } from 'twenty-sdk/logic-function';

import { WHATSAPP_IDS } from 'src/constants/universal-identifiers';
import type { WebhookPayload } from 'src/whatsapp/webhook-payload';
import { isMetaSignatureValid, isSameSecret } from 'src/whatsapp/webhook-signature';
import { phoneNumberClaimKey, readWhatsappSettings } from 'src/whatsapp/whatsapp-settings';

export const receiveWhatsappWebhook = async (request: RoutePayload<WebhookPayload>): Promise<ServerRouteResolverResult> => {
  const { appSecret, verifyToken, phoneNumberId } = readWhatsappSettings();

  if (request.requestContext.http.method === 'GET') {
    const query = request.queryStringParameters;
    return query['hub.mode'] === 'subscribe' && isSameSecret(query['hub.verify_token'] ?? '', verifyToken)
      ? new Response(query['hub.challenge'] ?? '', { status: 200, headers: { 'content-type': 'text/plain' } })
      : new Response({ error: 'The verify token does not match' }, { status: 403 });
  }

  if (!isMetaSignatureValid(appSecret, request.rawBody, request.headers['x-hub-signature-256'])) {
    return new Response({ error: 'Invalid signature' }, { status: 401 });
  }

  const payload = request.body;
  const isForConnectedNumber = payload?.entry?.some(({ changes }) => changes?.some(({ value }) => value?.metadata?.phone_number_id === phoneNumberId));
  const workspaceId = isForConnectedNumber ? await kv.get<string>(phoneNumberClaimKey(phoneNumberId), { scope: 'SERVER' }) : null;
  if (!payload || !workspaceId) return new Response({ skipped: 'Not for the connected number' });

  return { workspaceId, targetLogicFunctionUniversalIdentifier: WHATSAPP_IDS.processWebhook, payload };
};

export default defineLogicFunction({
  universalIdentifier: WHATSAPP_IDS.receiveWebhook,
  name: 'whatsapp-receive-webhook',
  description: 'Public address Meta calls: proves the call is from Meta and hands the messages over',
  timeoutSeconds: 15,
  handler: receiveWhatsappWebhook,
  serverRouteTriggerSettings: { httpMethods: ['GET', 'POST'], forwardedRequestHeaders: ['x-hub-signature-256'] },
});
