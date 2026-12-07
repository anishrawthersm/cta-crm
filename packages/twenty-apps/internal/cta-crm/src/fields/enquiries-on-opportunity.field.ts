import {
  defineField,
  FieldType,
  RelationType,
  STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS,
} from 'twenty-sdk/define';

import { OBJECT_IDS, RELATION_IDS } from 'src/constants/universal-identifiers';

export default defineField({
  universalIdentifier: RELATION_IDS.opportunityEnquiries,
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.opportunity.universalIdentifier,
  type: FieldType.RELATION,
  name: 'enquiries',
  label: 'Source enquiries',
  icon: 'IconInbox',
  relationTargetObjectMetadataUniversalIdentifier: OBJECT_IDS.enquiry,
  relationTargetFieldMetadataUniversalIdentifier: RELATION_IDS.enquiryOpportunity,
  universalSettings: {
    relationType: RelationType.ONE_TO_MANY,
  },
});
