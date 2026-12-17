import { defineView, ViewFilterOperand, ViewSortDirection } from 'twenty-sdk/define';

import { LABEL_FIELD_IDS, OBJECT_IDS, PRODUCT_DOCUMENT_FIELD_IDS as FIELDS, RELATION_IDS, VIEW_IDS } from 'src/constants/universal-identifiers';

// What a buyer can receive: approved, customer-facing versions, grouped by product through the sort.
export default defineView({
  universalIdentifier: VIEW_IDS.buyerDocuments,
  name: 'What a buyer can receive',
  objectUniversalIdentifier: OBJECT_IDS.productDocument,
  icon: 'IconFileCertificate',
  position: 0,
  fields: [
    LABEL_FIELD_IDS.productDocument,
    RELATION_IDS.productDocumentProduct,
    FIELDS.documentType,
    FIELDS.certificateScheme,
    FIELDS.lotNumber,
    FIELDS.version,
    FIELDS.validUntil,
    FIELDS.audience,
    FIELDS.file,
    FIELDS.reviewedBy,
  ].map((fieldMetadataUniversalIdentifier, position) => ({
    universalIdentifier: `4f8a2c61-7d3e-4b95-a0c8-${String(position).padStart(12, '0')}`,
    fieldMetadataUniversalIdentifier,
    position,
    isVisible: true,
    size: position === 0 ? 280 : 150,
  })),
  filters: [
    { universalIdentifier: 'ad8b29f3-5c1e-4e07-9b62-3f4d7a81c5e0', fieldMetadataUniversalIdentifier: FIELDS.status, operand: ViewFilterOperand.IS, value: ['APPROVED'] },
    { universalIdentifier: '6c3e91d4-2b7a-4f58-8e16-9d0a4b5c7e21', fieldMetadataUniversalIdentifier: FIELDS.audience, operand: ViewFilterOperand.IS, value: ['CUSTOMER_ON_REQUEST', 'PUBLIC'] },
  ],
  sorts: [{ universalIdentifier: 'e2b75a08-91c4-4d36-a7f3-58c0e6d1b492', fieldMetadataUniversalIdentifier: FIELDS.documentType, direction: ViewSortDirection.ASC }],
});
