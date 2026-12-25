import { defineView, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS, ViewFilterOperand, ViewSortDirection } from 'twenty-sdk/define';

import { RELATION_IDS, STANDARD_OBJECT_FIELD_IDS as FIELDS, VIEW_IDS } from 'src/constants/universal-identifiers';

const COMPANY = STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company;

// Weakest first; "Health computed at" shows how fresh each score is.
export default defineView({
  universalIdentifier: VIEW_IDS.atRiskAccounts,
  name: 'At-risk accounts',
  objectUniversalIdentifier: COMPANY.universalIdentifier,
  icon: 'IconHeartBroken',
  position: 1,
  fields: [
    COMPANY.fields.name.universalIdentifier,
    FIELDS.companyHealthScore,
    FIELDS.companyHealthBand,
    FIELDS.companyHealthPreviousBand,
    FIELDS.companyHealthComputedAt,
    FIELDS.companyTier,
    FIELDS.companyAccountGroup,
    FIELDS.companyTags,
    RELATION_IDS.companyParentCompany,
  ].map((fieldMetadataUniversalIdentifier, position) => ({
    universalIdentifier: `6a2d9e4f-3b7c-4e1a-9d8b-${String(position).padStart(12, '0')}`,
    fieldMetadataUniversalIdentifier,
    position,
    isVisible: true,
    size: position === 0 ? 260 : 150,
  })),
  filters: [{ universalIdentifier: '0233f3c2-dabb-4ef2-affd-b83abf9789ae', fieldMetadataUniversalIdentifier: FIELDS.companyHealthBand, operand: ViewFilterOperand.IS, value: ['AT_RISK'] }],
  sorts: [{ universalIdentifier: '9816a7cd-a2ae-4057-a498-e2367ac5b748', fieldMetadataUniversalIdentifier: FIELDS.companyHealthScore, direction: ViewSortDirection.ASC }],
});
