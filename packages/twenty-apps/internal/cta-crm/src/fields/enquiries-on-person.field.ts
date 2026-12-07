import {
  defineField,
  FieldType,
  RelationType,
  STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS,
} from 'twenty-sdk/define';

import { OBJECT_IDS, RELATION_IDS } from 'src/constants/universal-identifiers';

export default defineField({
  universalIdentifier: RELATION_IDS.personEnquiries,
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.person.universalIdentifier,
  type: FieldType.RELATION,
  name: 'enquiries',
  label: 'Enquiries',
  icon: 'IconInbox',
  relationTargetObjectMetadataUniversalIdentifier: OBJECT_IDS.enquiry,
  relationTargetFieldMetadataUniversalIdentifier: RELATION_IDS.enquiryContact,
  universalSettings: {
    relationType: RelationType.ONE_TO_MANY,
  },
});
