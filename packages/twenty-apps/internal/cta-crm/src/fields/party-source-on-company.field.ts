import { defineField, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { selectField } from 'src/constants/field-builders';
import { STANDARD_OBJECT_FIELD_IDS } from 'src/constants/universal-identifiers';
import { PARTY_SOURCES } from 'src/domain/crm-values';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier,
  ...selectField({ universalIdentifier: STANDARD_OBJECT_FIELD_IDS.companyPartySource, name: 'partySource', label: 'Source', icon: 'IconSitemap', options: PARTY_SOURCES }),
});
