import { defineField, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { textField } from 'src/constants/field-builders';
import { STANDARD_OBJECT_FIELD_IDS } from 'src/constants/universal-identifiers';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier,
  ...textField({ universalIdentifier: STANDARD_OBJECT_FIELD_IDS.companyAiSummary, name: 'aiSummary', label: 'AI summary', icon: 'IconSparkles', description: 'One-paragraph account summary written by the CTA worker; check before relying on it' }),
});
