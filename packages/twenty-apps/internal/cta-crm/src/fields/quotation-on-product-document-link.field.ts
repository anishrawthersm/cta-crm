import {
  defineField,
  FieldType,
  OnDeleteAction,
  RelationType,
} from 'twenty-sdk/define';

import { OBJECT_IDS, RELATION_IDS } from 'src/constants/universal-identifiers';

export default defineField({
  universalIdentifier: RELATION_IDS.documentLinkQuotation,
  objectUniversalIdentifier: OBJECT_IDS.productDocumentLink,
  type: FieldType.RELATION,
  name: 'quotation',
  label: 'Quotation',
  icon: 'IconFileInvoice',
  relationTargetObjectMetadataUniversalIdentifier: OBJECT_IDS.quotation,
  relationTargetFieldMetadataUniversalIdentifier: RELATION_IDS.quotationDocumentLinks,
  universalSettings: {
    relationType: RelationType.MANY_TO_ONE,
    onDelete: OnDeleteAction.SET_NULL,
    joinColumnName: 'quotationId',
  },
});
