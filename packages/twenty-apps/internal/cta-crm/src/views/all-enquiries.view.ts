import { defineView } from 'twenty-sdk/define';

import { ENQUIRY_FIELD_IDS as FIELDS, LABEL_FIELD_IDS, OBJECT_IDS, VIEW_IDS } from 'src/constants/universal-identifiers';

export default defineView({
  universalIdentifier: VIEW_IDS.allEnquiries,
  name: 'All enquiries',
  objectUniversalIdentifier: OBJECT_IDS.enquiry,
  icon: 'IconList',
  position: 0,
  fields: [LABEL_FIELD_IDS.enquiry, FIELDS.status, FIELDS.classification, FIELDS.receivedAt, FIELDS.assignedTo].map((fieldMetadataUniversalIdentifier, position) => ({
    universalIdentifier: `0777fed0-42fe-4ed8-a218-${String(position).padStart(12, '0')}`,
    fieldMetadataUniversalIdentifier,
    position,
    isVisible: true,
    size: position === 0 ? 280 : 180,
  })),
});
