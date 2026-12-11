import { defineView, ViewFilterOperand, ViewSortDirection } from 'twenty-sdk/define';

import { LABEL_FIELD_IDS, OBJECT_IDS, SERVICE_CASE_FIELD_IDS as FIELDS, VIEW_IDS } from 'src/constants/universal-identifiers';

const columns = (prefix: string) =>
  [LABEL_FIELD_IDS.serviceCase, FIELDS.status, FIELDS.priority, FIELDS.queue, FIELDS.assignedTo, FIELDS.firstResponseDueAt, FIELDS.resolutionDueAt, FIELDS.slaBreach].map(
    (fieldMetadataUniversalIdentifier, position) => ({
      universalIdentifier: `${prefix}${String(position).padStart(12, '0')}`,
      fieldMetadataUniversalIdentifier,
      position,
      isVisible: true,
      size: position === 0 ? 280 : 150,
    }),
  );

// The shared service inbox: every active case, soonest resolution deadline first.
export default defineView({
  universalIdentifier: VIEW_IDS.openCases,
  name: 'Service inbox',
  objectUniversalIdentifier: OBJECT_IDS.serviceCase,
  icon: 'IconInbox',
  position: 0,
  fields: columns('5b0d6a1e-4c2f-4a8b-9e01-'),
  filters: [{ universalIdentifier: '0c7d1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e2f', fieldMetadataUniversalIdentifier: FIELDS.status, operand: ViewFilterOperand.IS, value: ['NEW', 'OPEN', 'WAITING_ON_CUSTOMER'] }],
  sorts: [{ universalIdentifier: '1d8e2f3a-4b5c-4d6e-9f7a-8b9c0d1e2f3a', fieldMetadataUniversalIdentifier: FIELDS.resolutionDueAt, direction: ViewSortDirection.ASC }],
});
