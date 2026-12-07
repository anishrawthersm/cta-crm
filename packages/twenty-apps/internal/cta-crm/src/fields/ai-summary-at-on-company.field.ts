import { defineField, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { dateTimeField } from 'src/constants/field-builders';
import { STANDARD_OBJECT_FIELD_IDS } from 'src/constants/universal-identifiers';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier,
  ...dateTimeField({ universalIdentifier: STANDARD_OBJECT_FIELD_IDS.companyAiSummaryAt, name: 'aiSummaryAt', label: 'AI summary at', icon: 'IconClock' }),
});
