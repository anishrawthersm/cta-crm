import { defineField, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { selectField } from 'src/constants/field-builders';
import { STANDARD_OBJECT_FIELD_IDS } from 'src/constants/universal-identifiers';
import { EMAIL_VERIFICATION_STATUSES } from 'src/domain/crm-values';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.person.universalIdentifier,
  ...selectField({ universalIdentifier: STANDARD_OBJECT_FIELD_IDS.personEmailVerification, name: 'emailVerification', label: 'Email verification (ListClean)', icon: 'IconMailCheck', options: EMAIL_VERIFICATION_STATUSES }),
});
