import { defineView, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS, ViewFilterOperand, ViewSortDirection } from 'twenty-sdk/define';

import { RELATION_IDS, STANDARD_OBJECT_FIELD_IDS as FIELDS, VIEW_IDS } from 'src/constants/universal-identifiers';

const COMPANY = STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company;

// Every company that sits in a group, sorted so each group's members appear together.
export default defineView({
  universalIdentifier: VIEW_IDS.groupBuyers,
  name: 'Group buyers',
  objectUniversalIdentifier: COMPANY.universalIdentifier,
  icon: 'IconHierarchy',
  position: 2,
  fields: [
    COMPANY.fields.name.universalIdentifier,
    FIELDS.companyAccountGroup,
    RELATION_IDS.companyParentCompany,
    FIELDS.companyTier,
    FIELDS.companyHealthBand,
    FIELDS.companyHealthComputedAt,
    FIELDS.companyTags,
  ].map((fieldMetadataUniversalIdentifier, position) => ({
    universalIdentifier: `8e4b1c7d-5f2a-4b9e-a3c6-${String(position).padStart(12, '0')}`,
    fieldMetadataUniversalIdentifier,
    position,
    isVisible: true,
    size: position === 0 ? 260 : 160,
  })),
  filters: [{ universalIdentifier: '89ffbe11-0773-47d8-bb69-5ae5c5f0d7e3', fieldMetadataUniversalIdentifier: FIELDS.companyAccountGroup, operand: ViewFilterOperand.IS_NOT_EMPTY, value: '' }],
  sorts: [{ universalIdentifier: 'cf7e4b69-01e5-48e7-b0cf-970ddbc078be', fieldMetadataUniversalIdentifier: FIELDS.companyAccountGroup, direction: ViewSortDirection.ASC }],
});
