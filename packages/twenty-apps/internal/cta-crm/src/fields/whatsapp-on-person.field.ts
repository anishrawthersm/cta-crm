import { defineField, FieldType, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { STANDARD_OBJECT_FIELD_IDS } from 'src/constants/universal-identifiers';

export default defineField({
  universalIdentifier: STANDARD_OBJECT_FIELD_IDS.personWhatsapp,
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.person.universalIdentifier,
  type: FieldType.PHONES,
  // Not 'whatsapp': Twenty's dev seed (and some workspaces) already add a custom field by that name.
  name: 'whatsappNumber',
  label: 'WhatsApp',
  icon: 'IconBrandWhatsapp',
  isNullable: true,
});
