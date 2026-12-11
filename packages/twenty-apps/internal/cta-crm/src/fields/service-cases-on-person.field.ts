import {
  defineField,
  FieldType,
  RelationType,
  STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS,
} from 'twenty-sdk/define';

import { OBJECT_IDS, RELATION_IDS } from 'src/constants/universal-identifiers';

export default defineField({
  universalIdentifier: RELATION_IDS.personServiceCases,
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.person.universalIdentifier,
  type: FieldType.RELATION,
  name: 'serviceCases',
  label: 'Cases',
  icon: 'IconLifebuoy',
  relationTargetObjectMetadataUniversalIdentifier: OBJECT_IDS.serviceCase,
  relationTargetFieldMetadataUniversalIdentifier: RELATION_IDS.serviceCasePerson,
  universalSettings: {
    relationType: RelationType.ONE_TO_MANY,
  },
});
