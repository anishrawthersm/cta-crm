import { defineField, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { multiSelectField } from 'src/constants/field-builders';
import { STANDARD_OBJECT_FIELD_IDS } from 'src/constants/universal-identifiers';
import { COMPANY_TAGS } from 'src/domain/crm-values';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier,
  ...multiSelectField({ universalIdentifier: STANDARD_OBJECT_FIELD_IDS.companyTags, name: 'tags', label: 'Tags', icon: 'IconTags', options: COMPANY_TAGS }),
});
