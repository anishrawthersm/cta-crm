import {
  defineField,
  FieldType,
  RelationType,
} from 'twenty-sdk/define';

import { OBJECT_IDS, RELATION_IDS } from 'src/constants/universal-identifiers';

export default defineField({
  universalIdentifier: RELATION_IDS.productQuotations,
  objectUniversalIdentifier: OBJECT_IDS.product,
  type: FieldType.RELATION,
  name: 'quotations',
  label: 'Quotations',
  icon: 'IconFileInvoice',
  relationTargetObjectMetadataUniversalIdentifier: OBJECT_IDS.quotation,
  relationTargetFieldMetadataUniversalIdentifier: RELATION_IDS.quotationProduct,
  universalSettings: {
    relationType: RelationType.ONE_TO_MANY,
  },
});
