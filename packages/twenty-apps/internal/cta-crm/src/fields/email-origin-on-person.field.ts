import { defineField, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { selectField } from 'src/constants/field-builders';
import { STANDARD_OBJECT_FIELD_IDS } from 'src/constants/universal-identifiers';
import { EMAIL_ORIGINS } from 'src/domain/crm-values';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.person.universalIdentifier,
  ...selectField({ universalIdentifier: STANDARD_OBJECT_FIELD_IDS.personEmailOrigin, name: 'emailOrigin', label: 'Email address source', icon: 'IconMailQuestion', options: EMAIL_ORIGINS, description: 'A guessed address is never emailed (INSTRUCTIONS §5)' }),
});
