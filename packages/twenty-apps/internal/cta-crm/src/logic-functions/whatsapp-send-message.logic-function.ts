import { defineLogicFunction } from 'twenty-sdk/define';
import { kv, type SendAppMessagePayload, type SendAppMessageResult } from 'twenty-sdk/logic-function';

import { WHATSAPP_IDS } from 'src/constants/universal-identifiers';
import { deliverWhatsappMessage } from 'src/whatsapp/deliver-whatsapp-message';
import { withWhatsappConnection } from 'src/whatsapp/open-whatsapp-connection';

const handler = ({ connectedAccountId, threadExternalId, text, attachments }: SendAppMessagePayload): Promise<SendAppMessageResult> =>
  withWhatsappConnection(connectedAccountId, async ({ settings, graphApi }) => ({
    externalId: await deliverWhatsappMessage({ settings, graphApi, store: kv, threadExternalId, text, attachments }),
    sentAt: new Date().toISOString(),
  }));

export default defineLogicFunction({
  universalIdentifier: WHATSAPP_IDS.sendMessage,
  name: 'whatsapp-send-message',
  description: 'Sends a reply written in the CRM to its WhatsApp conversation',
  timeoutSeconds: 60,
  handler,
});
