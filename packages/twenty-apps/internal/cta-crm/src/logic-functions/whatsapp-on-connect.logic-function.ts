import { defineLogicFunction, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';
import { createMessageChannel, getConnection, kv, listMessageChannels } from 'twenty-sdk/logic-function';
import { getServerRouteUrl } from 'twenty-sdk/utils';

import { WHATSAPP_IDS } from 'src/constants/universal-identifiers';
import { createPersonDirectory } from 'src/whatsapp/person-directory';
import { phoneNumberClaimKey } from 'src/whatsapp/whatsapp-settings';

const handler = async ({ connectedAccountId }: { connectedAccountId: string }) => {
  const connection = await getConnection(connectedAccountId);
  if (!connection.externalAccountId) throw new Error('The WhatsApp connection has no phone number ID. Remove it and connect again.');

  const [existingChannel] = await listMessageChannels({ connectedAccountId });
  const channel =
    existingChannel ??
    (await createMessageChannel({
      connectedAccountId,
      handle: connection.handle,
      displayName: `WhatsApp ${connection.handle}`,
      visibility: 'SHARE_EVERYTHING',
      participantHandleFieldUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.person.fields.phones.universalIdentifier,
      messagingProvider: { universalIdentifier: WHATSAPP_IDS.messagingProvider },
    }));

  if (existingChannel === undefined) {
    await createPersonDirectory().createTask(
      'Finish the WhatsApp setup in Meta',
      `In the Meta app, open WhatsApp, Configuration, and enter this callback address:\n\n${getServerRouteUrl(WHATSAPP_IDS.receiveWebhook)}\n\nType the verify token saved in the CTA CRM settings, then subscribe to "messages". If the address starts with http://localhost, replace that part with the public https address of the CRM, because Meta cannot reach localhost.`,
    );
  }

  // The server stores the claiming workspace itself; incoming messages are routed by it.
  await kv.set(phoneNumberClaimKey(connection.externalAccountId), undefined, { scope: 'SERVER' });
  return { messageChannelId: channel.id };
};

export default defineLogicFunction({
  universalIdentifier: WHATSAPP_IDS.onConnect,
  name: 'whatsapp-on-connect',
  description: 'Creates the WhatsApp message channel once the business number is connected',
  timeoutSeconds: 30,
  handler,
});
