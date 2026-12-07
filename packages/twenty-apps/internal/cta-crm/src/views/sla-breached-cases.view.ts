import { defineView, ViewFilterOperand } from 'twenty-sdk/define';

import { LABEL_FIELD_IDS, OBJECT_IDS, SERVICE_CASE_FIELD_IDS as FIELDS, VIEW_IDS } from 'src/constants/universal-identifiers';

export default defineView({
  universalIdentifier: VIEW_IDS.slaBreached,
  name: 'SLA breached',
  objectUniversalIdentifier: OBJECT_IDS.serviceCase,
  icon: 'IconAlertTriangle',
  position: 2,
  fields: [LABEL_FIELD_IDS.serviceCase, FIELDS.slaBreach, FIELDS.status, FIELDS.queue, FIELDS.assignedTo].map((fieldMetadataUniversalIdentifier, position) => ({
    universalIdentifier: `7d2f8c3a-6e4b-4cad-9023-${String(position).padStart(12, '0')}`,
    fieldMetadataUniversalIdentifier,
    position,
    isVisible: true,
    size: position === 0 ? 280 : 150,
  })),
  filters: [{ universalIdentifier: '4a1b5c6d-7e8f-4a9b-8cad-1e2f3a4b5c6d', fieldMetadataUniversalIdentifier: FIELDS.slaBreach, operand: ViewFilterOperand.IS_NOT, value: ['NONE'] }],
});
