import { defineLogicFunction } from 'twenty-sdk/define';
import type { IdentifyAccountPayload, IdentifyAccountResult } from 'twenty-sdk/logic-function';

import { WHATSAPP_IDS } from 'src/constants/universal-identifiers';
import { createGraphApiClient } from 'src/whatsapp/graph-api.client';
import { readWhatsappSettings, toDigits } from 'src/whatsapp/whatsapp-settings';

const handler = async ({ accessToken }: IdentifyAccountPayload): Promise<IdentifyAccountResult> => {
  const settings = readWhatsappSettings();
  if (settings.phoneNumberId === '') {
    throw new Error('Fill in the WhatsApp phone number ID in the CTA CRM settings first, then connect again.');
  }

  const { displayPhoneNumber, verifiedName } = await createGraphApiClient(settings, accessToken).getPhoneNumber();
  return { externalAccountId: settings.phoneNumberId, handle: `+${toDigits(displayPhoneNumber)}`, name: verifiedName || 'WhatsApp Business' };
};

export default defineLogicFunction({
  universalIdentifier: WHATSAPP_IDS.identifyAccount,
  name: 'whatsapp-identify-account',
  description: 'Checks a WhatsApp access token with Meta and reads the business number it belongs to',
  timeoutSeconds: 20,
  handler,
});
