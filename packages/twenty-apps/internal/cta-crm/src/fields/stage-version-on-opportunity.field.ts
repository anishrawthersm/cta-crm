import { defineField, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { numberField } from 'src/constants/field-builders';
import { STANDARD_OBJECT_FIELD_IDS } from 'src/constants/universal-identifiers';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.opportunity.universalIdentifier,
  ...numberField({ universalIdentifier: STANDARD_OBJECT_FIELD_IDS.opportunityStageVersion, name: 'stageVersion', label: 'Stage version', icon: 'IconVersions', defaultValue: 1 }),
});
