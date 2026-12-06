import {
  defineField,
  FieldType,
  RelationType,
} from 'twenty-sdk/define';

import { OBJECT_IDS, RELATION_IDS } from 'src/constants/universal-identifiers';

export default defineField({
  universalIdentifier: RELATION_IDS.productManufacturingJobs,
  objectUniversalIdentifier: OBJECT_IDS.product,
  type: FieldType.RELATION,
  name: 'manufacturingJobs',
  label: 'Contract manufacturing jobs',
  icon: 'IconBuildingFactory2',
  relationTargetObjectMetadataUniversalIdentifier: OBJECT_IDS.manufacturingJob,
  relationTargetFieldMetadataUniversalIdentifier: RELATION_IDS.manufacturingJobProduct,
  universalSettings: {
    relationType: RelationType.ONE_TO_MANY,
  },
});
