import { defineView } from 'twenty-sdk/define';

import { LABEL_FIELD_IDS, OBJECT_IDS, SERVICE_CASE_FIELD_IDS as FIELDS, VIEW_IDS } from 'src/constants/universal-identifiers';

export default defineView({
  universalIdentifier: VIEW_IDS.allCases,
  name: 'All cases',
  objectUniversalIdentifier: OBJECT_IDS.serviceCase,
  icon: 'IconList',
  position: 3,
  fields: [LABEL_FIELD_IDS.serviceCase, FIELDS.status, FIELDS.priority, FIELDS.queue, FIELDS.assignedTo, FIELDS.resolutionDueAt].map((fieldMetadataUniversalIdentifier, position) => ({
    universalIdentifier: `66a44be2-99e0-4a37-9bd8-${String(position).padStart(12, '0')}`,
    fieldMetadataUniversalIdentifier,
    position,
    isVisible: true,
    size: position === 0 ? 280 : 150,
  })),
});
