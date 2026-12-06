import {
  defineField,
  FieldType,
  OnDeleteAction,
  RelationType,
} from 'twenty-sdk/define';

import { OBJECT_IDS, RELATION_IDS } from 'src/constants/universal-identifiers';

export default defineField({
  universalIdentifier: RELATION_IDS.supplierQuoteProduct,
  objectUniversalIdentifier: OBJECT_IDS.supplierQuote,
  type: FieldType.RELATION,
  name: 'product',
  label: 'Product',
  icon: 'IconLeaf',
  relationTargetObjectMetadataUniversalIdentifier: OBJECT_IDS.product,
  relationTargetFieldMetadataUniversalIdentifier: RELATION_IDS.productSupplierQuotes,
  universalSettings: {
    relationType: RelationType.MANY_TO_ONE,
    onDelete: OnDeleteAction.SET_NULL,
    joinColumnName: 'productId',
  },
});
