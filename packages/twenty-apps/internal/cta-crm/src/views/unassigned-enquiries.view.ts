import { defineView, ViewFilterOperand } from 'twenty-sdk/define';

import { ENQUIRY_FIELD_IDS as FIELDS, LABEL_FIELD_IDS, OBJECT_IDS, VIEW_IDS } from 'src/constants/universal-identifiers';

// New enquiries that routing could not place (no rules set, or every owner at capacity).
export default defineView({
  universalIdentifier: VIEW_IDS.unassignedEnquiries,
  name: 'Unassigned enquiries',
  objectUniversalIdentifier: OBJECT_IDS.enquiry,
  icon: 'IconInbox',
  position: 1,
  fields: [LABEL_FIELD_IDS.enquiry, FIELDS.classification, FIELDS.receivedAt, FIELDS.assignmentReason].map((fieldMetadataUniversalIdentifier, position) => ({
    universalIdentifier: `8d2f6a1c-3b4e-4c5d-9e6f-${String(position).padStart(12, '0')}`,
    fieldMetadataUniversalIdentifier,
    position,
    isVisible: true,
    size: position === 0 ? 280 : 180,
  })),
  filters: [
    { universalIdentifier: '9e3a7b2d-4c5f-4d6e-8f7a-1b2c3d4e5f60', fieldMetadataUniversalIdentifier: FIELDS.status, operand: ViewFilterOperand.IS, value: ['NEW'] },
    { universalIdentifier: 'a04b8c3e-5d6a-4e7f-9a8b-2c3d4e5f6a71', fieldMetadataUniversalIdentifier: FIELDS.assignedTo, operand: ViewFilterOperand.IS_EMPTY, value: '' },
  ],
});
