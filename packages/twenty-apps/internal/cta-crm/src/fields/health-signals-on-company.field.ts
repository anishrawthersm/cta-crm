import { defineField, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { rawJsonField } from 'src/constants/field-builders';
import { STANDARD_OBJECT_FIELD_IDS } from 'src/constants/universal-identifiers';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier,
  ...rawJsonField({ universalIdentifier: STANDARD_OBJECT_FIELD_IDS.companyHealthSignals, name: 'healthSignals', label: 'Health signals', icon: 'IconListDetails', description: 'Each signal with its weight, reading and points at the last computation' }),
});
