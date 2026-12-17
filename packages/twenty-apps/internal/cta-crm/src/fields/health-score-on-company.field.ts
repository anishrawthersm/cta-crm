import { defineField, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { numberField } from 'src/constants/field-builders';
import { STANDARD_OBJECT_FIELD_IDS } from 'src/constants/universal-identifiers';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier,
  ...numberField({ universalIdentifier: STANDARD_OBJECT_FIELD_IDS.companyHealthScore, name: 'healthScore', label: 'Health score', icon: 'IconHeartbeat', description: '0 to 100 from the signals in the account health guide; see Health signals for the parts' }),
});
