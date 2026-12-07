import {
  defineField,
  FieldType,
  RelationType,
  STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS,
} from 'twenty-sdk/define';

import { OBJECT_IDS, RELATION_IDS } from 'src/constants/universal-identifiers';

export default defineField({
  universalIdentifier: RELATION_IDS.companyInteractions,
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier,
  type: FieldType.RELATION,
  name: 'interactions',
  label: 'Activities',
  icon: 'IconMessages',
  relationTargetObjectMetadataUniversalIdentifier: OBJECT_IDS.interaction,
  relationTargetFieldMetadataUniversalIdentifier: RELATION_IDS.interactionCompany,
  universalSettings: {
    relationType: RelationType.ONE_TO_MANY,
  },
});
