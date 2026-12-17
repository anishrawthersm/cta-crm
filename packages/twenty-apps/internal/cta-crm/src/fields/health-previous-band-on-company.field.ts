import { defineField, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { selectField } from 'src/constants/field-builders';
import { STANDARD_OBJECT_FIELD_IDS } from 'src/constants/universal-identifiers';
import { HEALTH_BANDS } from 'src/domain/crm-values';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier,
  ...selectField({ universalIdentifier: STANDARD_OBJECT_FIELD_IDS.companyHealthPreviousBand, name: 'healthPreviousBand', label: 'Previous health', icon: 'IconHistory', options: HEALTH_BANDS }),
});
