import { defineField, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { selectField } from 'src/constants/field-builders';
import { STANDARD_OBJECT_FIELD_IDS } from 'src/constants/universal-identifiers';
import { HEALTH_BANDS } from 'src/domain/crm-values';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier,
  ...selectField({ universalIdentifier: STANDARD_OBJECT_FIELD_IDS.companyHealthBand, name: 'healthBand', label: 'Health', icon: 'IconHeartRateMonitor', description: 'Healthy 70 and up; Watch 40 to 69; At risk below 40', options: HEALTH_BANDS }),
});
