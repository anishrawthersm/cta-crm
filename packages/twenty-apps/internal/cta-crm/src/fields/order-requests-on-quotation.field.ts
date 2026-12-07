import { defineField, FieldType, RelationType } from 'twenty-sdk/define';

import { OBJECT_IDS, RELATION_IDS } from 'src/constants/universal-identifiers';

export default defineField({
  universalIdentifier: RELATION_IDS.quotationOrderRequests,
  objectUniversalIdentifier: OBJECT_IDS.quotation,
  type: FieldType.RELATION,
  name: 'orderRequests',
  label: 'Order requests',
  icon: 'IconTruckDelivery',
  relationTargetObjectMetadataUniversalIdentifier: OBJECT_IDS.orderRequest,
  relationTargetFieldMetadataUniversalIdentifier: RELATION_IDS.orderRequestQuotation,
  universalSettings: {
    relationType: RelationType.ONE_TO_MANY,
  },
});
