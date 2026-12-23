import { defineLogicFunction } from 'twenty-sdk/define';
import { kv, type StartAppConversationPayload, type StartAppConversationResult } from 'twenty-sdk/logic-function';

import { WHATSAPP_IDS } from 'src/constants/universal-identifiers';
import { customerFromPhone } from 'src/whatsapp/conversation-state';
import { deliverWhatsappMessage } from 'src/whatsapp/deliver-whatsapp-message';
import { withWhatsappConnection } from 'src/whatsapp/open-whatsapp-connection';
import { createPersonDirectory } from 'src/whatsapp/person-directory';

const handler = async ({ connectedAccountId, text, recipients }: StartAppConversationPayload): Promise<StartAppConversationResult> => {
  const [recipient, ...otherRecipients] = recipients;
  if (recipient === undefined || otherRecipients.length > 0) throw new Error('Choose exactly one person to message on WhatsApp.');

  const phone = await createPersonDirectory().findWhatsappPhone(recipient.personId);
  if (phone === undefined) throw new Error('This person has no phone number with a country code. Add one and try again.');
  const { threadExternalId, handle } = customerFromPhone(phone);

  return withWhatsappConnection(connectedAccountId, async ({ settings, graphApi }) => ({
    externalId: await deliverWhatsappMessage({ settings, graphApi, store: kv, threadExternalId, text }),
    threadExternalId,
    sentAt: new Date().toISOString(),
    recipients: [{ personId: recipient.personId, handle }],
  }));
};

export default defineLogicFunction({
  universalIdentifier: WHATSAPP_IDS.startConversation,
  name: 'whatsapp-start-conversation',
  description: 'Writes to a person on WhatsApp from their CRM record',
  timeoutSeconds: 60,
  handler,
});
