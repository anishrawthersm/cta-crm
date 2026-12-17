import {
  defineField,
  FieldType,
  RelationType,
  STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS,
} from 'twenty-sdk/define';

import { OBJECT_IDS, RELATION_IDS } from 'src/constants/universal-identifiers';

export default defineField({
  universalIdentifier: RELATION_IDS.opportunityBuyingRoles,
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.opportunity.universalIdentifier,
  type: FieldType.RELATION,
  name: 'buyingRoles',
  label: 'Buying roles',
  icon: 'IconUsersGroup',
  relationTargetObjectMetadataUniversalIdentifier: OBJECT_IDS.buyingRole,
  relationTargetFieldMetadataUniversalIdentifier: RELATION_IDS.buyingRoleOpportunity,
  universalSettings: {
    relationType: RelationType.ONE_TO_MANY,
  },
});
