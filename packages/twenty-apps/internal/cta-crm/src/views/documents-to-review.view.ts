import { defineView, ViewFilterOperand, ViewSortDirection } from 'twenty-sdk/define';

import { LABEL_FIELD_IDS, OBJECT_IDS, PRODUCT_DOCUMENT_FIELD_IDS as FIELDS, RELATION_IDS, VIEW_IDS } from 'src/constants/universal-identifiers';

export default defineView({
  universalIdentifier: VIEW_IDS.documentsToReview,
  name: 'Documents to review',
  objectUniversalIdentifier: OBJECT_IDS.productDocument,
  icon: 'IconChecklist',
  position: 1,
  fields: [
    LABEL_FIELD_IDS.productDocument,
    RELATION_IDS.productDocumentProduct,
    FIELDS.documentType,
    FIELDS.lotNumber,
    FIELDS.version,
    FIELDS.validUntil,
    FIELDS.audience,
    FIELDS.file,
    FIELDS.submittedAt,
  ].map((fieldMetadataUniversalIdentifier, position) => ({
    universalIdentifier: `b17d5e93-4a2c-4c68-9f0b-${String(position).padStart(12, '0')}`,
    fieldMetadataUniversalIdentifier,
    position,
    isVisible: true,
    size: position === 0 ? 280 : 150,
  })),
  filters: [{ universalIdentifier: '58e0c4a7-3d9f-4b21-86a5-c1f7e2d09b36', fieldMetadataUniversalIdentifier: FIELDS.status, operand: ViewFilterOperand.IS, value: ['IN_REVIEW'] }],
  sorts: [{ universalIdentifier: '0a9f63d2-7e5b-48c1-b4d8-2e6c91a5f073', fieldMetadataUniversalIdentifier: FIELDS.submittedAt, direction: ViewSortDirection.ASC }],
});
