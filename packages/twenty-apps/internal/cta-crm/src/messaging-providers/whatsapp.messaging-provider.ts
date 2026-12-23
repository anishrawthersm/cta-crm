import { defineMessagingProvider } from 'twenty-sdk/define';

import { WHATSAPP_IDS } from 'src/constants/universal-identifiers';

export default defineMessagingProvider({
  universalIdentifier: WHATSAPP_IDS.messagingProvider,
  name: 'cta-whatsapp-messages',
  displayName: 'WhatsApp',
  conversationStyle: 'chat',
  connectionProviderUniversalIdentifier: WHATSAPP_IDS.connectionProvider,
  sendMessageLogicFunctionUniversalIdentifier: WHATSAPP_IDS.sendMessage,
  startConversationLogicFunctionUniversalIdentifier: WHATSAPP_IDS.startConversation,
  markThreadAsReadLogicFunctionUniversalIdentifier: WHATSAPP_IDS.markThreadAsRead,
});
