import { defineConnectionProvider } from 'twenty-sdk/define';

import { WHATSAPP_IDS } from 'src/constants/universal-identifiers';
import { WHATSAPP_CONNECTION_PROVIDER_NAME } from 'src/whatsapp/whatsapp-settings';

export default defineConnectionProvider({
  universalIdentifier: WHATSAPP_IDS.connectionProvider,
  name: WHATSAPP_CONNECTION_PROVIDER_NAME,
  displayName: 'WhatsApp Business (Meta)',
  type: 'api-key',
  // Twenty shows the reply box only for connections owned by a user.
  scope: 'USER',
  identifyAccountLogicFunctionUniversalIdentifier: WHATSAPP_IDS.identifyAccount,
  onConnectLogicFunctionUniversalIdentifier: WHATSAPP_IDS.onConnect,
});
