import {
  defineField,
  FieldType,
  OnDeleteAction,
  RelationType,
} from 'twenty-sdk/define';

import { OBJECT_IDS, RELATION_IDS } from 'src/constants/universal-identifiers';

export default defineField({
  universalIdentifier: RELATION_IDS.manufacturingJobProduct,
  objectUniversalIdentifier: OBJECT_IDS.manufacturingJob,
  type: FieldType.RELATION,
  name: 'product',
  label: 'Product',
  icon: 'IconLeaf',
  relationTargetObjectMetadataUniversalIdentifier: OBJECT_IDS.product,
  relationTargetFieldMetadataUniversalIdentifier: RELATION_IDS.productManufacturingJobs,
  universalSettings: {
    relationType: RelationType.MANY_TO_ONE,
    onDelete: OnDeleteAction.SET_NULL,
    joinColumnName: 'productId',
  },
});
