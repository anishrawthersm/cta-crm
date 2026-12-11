import {
  defineField,
  FieldType,
  OnDeleteAction,
  RelationType,
} from 'twenty-sdk/define';

import { OBJECT_IDS, RELATION_IDS } from 'src/constants/universal-identifiers';

export default defineField({
  universalIdentifier: RELATION_IDS.quotationEnquiry,
  objectUniversalIdentifier: OBJECT_IDS.quotation,
  type: FieldType.RELATION,
  name: 'enquiry',
  label: 'Enquiry',
  icon: 'IconInbox',
  relationTargetObjectMetadataUniversalIdentifier: OBJECT_IDS.enquiry,
  relationTargetFieldMetadataUniversalIdentifier: RELATION_IDS.enquiryQuotations,
  universalSettings: {
    relationType: RelationType.MANY_TO_ONE,
    onDelete: OnDeleteAction.SET_NULL,
    joinColumnName: 'enquiryId',
  },
});
