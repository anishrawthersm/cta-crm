import {
  defineField,
  FieldType,
  RelationType,
} from 'twenty-sdk/define';

import { OBJECT_IDS, RELATION_IDS } from 'src/constants/universal-identifiers';

export default defineField({
  universalIdentifier: RELATION_IDS.productEnquiries,
  objectUniversalIdentifier: OBJECT_IDS.product,
  type: FieldType.RELATION,
  name: 'enquiries',
  label: 'Enquiries',
  icon: 'IconInbox',
  relationTargetObjectMetadataUniversalIdentifier: OBJECT_IDS.enquiry,
  relationTargetFieldMetadataUniversalIdentifier: RELATION_IDS.enquiryProduct,
  universalSettings: {
    relationType: RelationType.ONE_TO_MANY,
  },
});
