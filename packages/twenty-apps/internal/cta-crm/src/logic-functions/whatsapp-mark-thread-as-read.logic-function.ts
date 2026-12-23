import { defineLogicFunction } from 'twenty-sdk/define';
import { kv, type MarkAppThreadAsReadPayload } from 'twenty-sdk/logic-function';

import { WHATSAPP_IDS } from 'src/constants/universal-identifiers';
import { readConversationState } from 'src/whatsapp/conversation-state';
import { isRecipientAllowed } from 'src/whatsapp/deliver-whatsapp-message';
import { withWhatsappConnection } from 'src/whatsapp/open-whatsapp-connection';

const handler = ({ connectedAccountId, threadExternalId }: MarkAppThreadAsReadPayload) =>
  withWhatsappConnection(connectedAccountId, async ({ settings, graphApi }) => {
    const { lastInboundMessageId } = await readConversationState(kv, threadExternalId);
    // Blue ticks are visible to the customer, so they follow the same switch as messages.
    if (lastInboundMessageId === undefined || !isRecipientAllowed(settings, threadExternalId)) return { ok: true, marked: false };
    await graphApi.markAsRead(lastInboundMessageId);
    return { ok: true, marked: true };
  });

export default defineLogicFunction({
  universalIdentifier: WHATSAPP_IDS.markThreadAsRead,
  name: 'whatsapp-mark-thread-as-read',
  description: 'Shows the customer blue ticks once their message is read in the CRM',
  timeoutSeconds: 30,
  handler,
});
