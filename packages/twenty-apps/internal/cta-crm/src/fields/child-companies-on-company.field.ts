import {
  defineField,
  FieldType,
  RelationType,
  STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS,
} from 'twenty-sdk/define';

import { RELATION_IDS } from 'src/constants/universal-identifiers';

const COMPANY = STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier;

export default defineField({
  universalIdentifier: RELATION_IDS.companyChildCompanies,
  objectUniversalIdentifier: COMPANY,
  type: FieldType.RELATION,
  name: 'childCompanies',
  label: 'Plants and subsidiaries',
  icon: 'IconHierarchy2',
  relationTargetObjectMetadataUniversalIdentifier: COMPANY,
  relationTargetFieldMetadataUniversalIdentifier: RELATION_IDS.companyParentCompany,
  universalSettings: {
    relationType: RelationType.ONE_TO_MANY,
  },
});
