import {
  defineField,
  FieldType,
  RelationType,
} from 'twenty-sdk/define';

import { OBJECT_IDS, RELATION_IDS } from 'src/constants/universal-identifiers';

export default defineField({
  universalIdentifier: RELATION_IDS.productSupplierQuotes,
  objectUniversalIdentifier: OBJECT_IDS.product,
  type: FieldType.RELATION,
  name: 'supplierQuotes',
  label: 'Supplier quotes',
  icon: 'IconReceipt',
  relationTargetObjectMetadataUniversalIdentifier: OBJECT_IDS.supplierQuote,
  relationTargetFieldMetadataUniversalIdentifier: RELATION_IDS.supplierQuoteProduct,
  universalSettings: {
    relationType: RelationType.ONE_TO_MANY,
  },
});
