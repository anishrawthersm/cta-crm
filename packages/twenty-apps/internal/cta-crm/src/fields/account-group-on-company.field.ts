import { defineField, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { textField } from 'src/constants/field-builders';
import { STANDARD_OBJECT_FIELD_IDS } from 'src/constants/universal-identifiers';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier,
  ...textField({ universalIdentifier: STANDARD_OBJECT_FIELD_IDS.companyAccountGroup, name: 'accountGroup', label: 'Group', icon: 'IconHierarchy3', description: 'Top company of the group this company belongs to; kept by the parent command and the daily health run' }),
});
