import { defineField, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { dateTimeField } from 'src/constants/field-builders';
import { STANDARD_OBJECT_FIELD_IDS } from 'src/constants/universal-identifiers';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier,
  ...dateTimeField({ universalIdentifier: STANDARD_OBJECT_FIELD_IDS.companyHealthComputedAt, name: 'healthComputedAt', label: 'Health computed at', icon: 'IconClock', description: 'When the health score was last worked out; older than 36 hours means stale' }),
});
