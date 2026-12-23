import { defineLogicFunction } from 'twenty-sdk/define';
import { ingestMessages, kv, listConnections, listMessageChannels, RetryableLogicFunctionError, uploadMessageAttachment } from 'twenty-sdk/logic-function';

import { WHATSAPP_IDS } from 'src/constants/universal-identifiers';
import { withWhatsappConnection } from 'src/whatsapp/open-whatsapp-connection';
import { createPersonDirectory } from 'src/whatsapp/person-directory';
import { processWhatsappWebhook } from 'src/whatsapp/process-whatsapp-webhook';
import type { WebhookPayload } from 'src/whatsapp/webhook-payload';
import { readWhatsappSettings, WHATSAPP_CONNECTION_PROVIDER_NAME } from 'src/whatsapp/whatsapp-settings';

const handler = async (payload: WebhookPayload) => {
  const { phoneNumberId } = readWhatsappSettings();
  const connections = await listConnections({ providerName: WHATSAPP_CONNECTION_PROVIDER_NAME });
  const connection = connections.find(({ externalAccountId }) => externalAccountId === phoneNumberId);
  if (connection === undefined) return { ok: false, reason: 'WhatsApp is not connected' };

  const [channel] = await listMessageChannels({ connectedAccountId: connection.id });
  if (channel === undefined) return { ok: false, reason: 'WhatsApp has no message channel. Reconnect it.' };

  try {
    return await withWhatsappConnection(connection.id, async ({ settings, graphApi }) => ({
      ok: true,
      ...(await processWhatsappWebhook(
        {
          phoneNumberId: settings.phoneNumberId,
          businessHandle: channel.handle,
          store: kv,
          people: createPersonDirectory(),
          graphApi,
          ingest: async (message) => {
            const [ingested] = await ingestMessages({ messageChannelId: channel.id, messages: [message] });
            if (ingested === undefined) throw new Error(`The CRM did not save WhatsApp message ${message.externalId}`);
            return ingested;
          },
          upload: (filename, content) => uploadMessageAttachment({ filename, content }),
        },
        payload,
      )),
    }));
  } catch (error) {
    // Meta was already told the call succeeded and will not repeat it; only this error type is retried.
    throw new RetryableLogicFunctionError(error instanceof Error ? error.message : String(error));
  }
};

export default defineLogicFunction({
  universalIdentifier: WHATSAPP_IDS.processWebhook,
  name: 'whatsapp-process-webhook',
  description: 'Saves incoming WhatsApp messages on the right person and reports messages that were not delivered',
  timeoutSeconds: 120,
  handler,
});
