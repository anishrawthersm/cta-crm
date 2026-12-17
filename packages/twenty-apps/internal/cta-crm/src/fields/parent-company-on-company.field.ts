import {
  defineField,
  FieldType,
  OnDeleteAction,
  RelationType,
  STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS,
} from 'twenty-sdk/define';

import { RELATION_IDS } from 'src/constants/universal-identifiers';

const COMPANY = STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier;

// Set it through /companies/parent, which refuses loops and groups deeper than four levels.
export default defineField({
  universalIdentifier: RELATION_IDS.companyParentCompany,
  objectUniversalIdentifier: COMPANY,
  type: FieldType.RELATION,
  name: 'parentCompany',
  label: 'Parent company',
  icon: 'IconHierarchy',
  description: 'Group or head office this company belongs to (set through /companies/parent)',
  relationTargetObjectMetadataUniversalIdentifier: COMPANY,
  relationTargetFieldMetadataUniversalIdentifier: RELATION_IDS.companyChildCompanies,
  universalSettings: {
    relationType: RelationType.MANY_TO_ONE,
    onDelete: OnDeleteAction.SET_NULL,
    joinColumnName: 'parentCompanyId',
  },
});
