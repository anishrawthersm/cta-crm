import { defineView, ViewFilterOperand } from 'twenty-sdk/define';

import { LABEL_FIELD_IDS, OBJECT_IDS, SERVICE_CASE_FIELD_IDS as FIELDS, VIEW_IDS } from 'src/constants/universal-identifiers';

// Mail from senders not yet linked to a contact waits here for identity review.
export default defineView({
  universalIdentifier: VIEW_IDS.intakeQueue,
  name: 'Case intake',
  objectUniversalIdentifier: OBJECT_IDS.serviceCase,
  icon: 'IconUserQuestion',
  position: 1,
  fields: [LABEL_FIELD_IDS.serviceCase, FIELDS.status, FIELDS.firstResponseDueAt].map((fieldMetadataUniversalIdentifier, position) => ({
    universalIdentifier: `6c1e7b2f-5d3a-4b9c-8f12-${String(position).padStart(12, '0')}`,
    fieldMetadataUniversalIdentifier,
    position,
    isVisible: true,
    size: position === 0 ? 280 : 150,
  })),
  filters: [
    { universalIdentifier: '2e9f3a4b-5c6d-4e7f-8a8b-9c0d1e2f3a4b', fieldMetadataUniversalIdentifier: FIELDS.queue, operand: ViewFilterOperand.IS, value: ['INTAKE'] },
    { universalIdentifier: '3f0a4b5c-6d7e-4f8a-9b9c-0d1e2f3a4b5c', fieldMetadataUniversalIdentifier: FIELDS.status, operand: ViewFilterOperand.IS_NOT, value: ['RESOLVED', 'CLOSED'] },
  ],
});
