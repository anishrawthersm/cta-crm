import {
  defineField,
  FieldType,
  RelationType,
} from 'twenty-sdk/define';

import { OBJECT_IDS, RELATION_IDS } from 'src/constants/universal-identifiers';

export default defineField({
  universalIdentifier: RELATION_IDS.enquiryQuotations,
  objectUniversalIdentifier: OBJECT_IDS.enquiry,
  type: FieldType.RELATION,
  name: 'quotations',
  label: 'Quotations',
  icon: 'IconFileInvoice',
  relationTargetObjectMetadataUniversalIdentifier: OBJECT_IDS.quotation,
  relationTargetFieldMetadataUniversalIdentifier: RELATION_IDS.quotationEnquiry,
  universalSettings: {
    relationType: RelationType.ONE_TO_MANY,
  },
});
