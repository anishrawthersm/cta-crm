import { defineField, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { textField } from 'src/constants/field-builders';
import { STANDARD_OBJECT_FIELD_IDS } from 'src/constants/universal-identifiers';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier,
  ...textField({ universalIdentifier: STANDARD_OBJECT_FIELD_IDS.companyAiSummarySource, name: 'aiSummarySource', label: 'AI summary source', icon: 'IconFileSearch', description: 'Model, prompt version, run ID and cited record IDs' }),
});
