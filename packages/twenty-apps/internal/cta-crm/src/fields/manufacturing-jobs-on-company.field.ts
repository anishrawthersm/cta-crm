import {
  defineField,
  FieldType,
  RelationType,
  STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS,
} from 'twenty-sdk/define';

import { OBJECT_IDS, RELATION_IDS } from 'src/constants/universal-identifiers';

export default defineField({
  universalIdentifier: RELATION_IDS.companyManufacturingJobs,
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier,
  type: FieldType.RELATION,
  name: 'manufacturingJobs',
  label: 'Contract manufacturing jobs',
  icon: 'IconBuildingFactory2',
  relationTargetObjectMetadataUniversalIdentifier: OBJECT_IDS.manufacturingJob,
  relationTargetFieldMetadataUniversalIdentifier: RELATION_IDS.manufacturingJobClient,
  universalSettings: {
    relationType: RelationType.ONE_TO_MANY,
  },
});
