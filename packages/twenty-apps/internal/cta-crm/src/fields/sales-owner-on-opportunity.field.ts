import { defineField, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { textField } from 'src/constants/field-builders';
import { STANDARD_OBJECT_FIELD_IDS } from 'src/constants/universal-identifiers';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.opportunity.universalIdentifier,
  ...textField({ universalIdentifier: STANDARD_OBJECT_FIELD_IDS.opportunitySalesOwner, name: 'salesOwner', label: 'Sales owner', icon: 'IconUserCircle', description: 'Sales owner name as used in routing and quotas; copied from the enquiry when converted' }),
});
