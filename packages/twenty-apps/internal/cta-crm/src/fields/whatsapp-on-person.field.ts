import { defineField, FieldType, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { STANDARD_OBJECT_FIELD_IDS } from 'src/constants/universal-identifiers';

export default defineField({
  universalIdentifier: STANDARD_OBJECT_FIELD_IDS.personWhatsapp,
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.person.universalIdentifier,
  type: FieldType.PHONES,
  name: 'whatsapp',
  label: 'WhatsApp',
  icon: 'IconBrandWhatsapp',
  isNullable: true,
});
