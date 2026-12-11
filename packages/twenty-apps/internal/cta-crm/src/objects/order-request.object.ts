import { defineObject } from 'twenty-sdk/define';

import { dateTimeField, rawJsonField, selectField, textField } from 'src/constants/field-builders';
import { LABEL_FIELD_IDS, OBJECT_IDS } from 'src/constants/universal-identifiers';
import { ORDER_REQUEST_STATUSES } from 'src/domain/crm-values';

// Spec §2.2 / §3 OrderReference: one idempotent order request per accepted quotation revision.
export default defineObject({
  universalIdentifier: OBJECT_IDS.orderRequest,
  nameSingular: 'orderRequest',
  namePlural: 'orderRequests',
  labelSingular: 'Order request',
  labelPlural: 'Order requests',
  description: 'Order handed to the ERP or accounts from a won quotation, built from its frozen terms',
  icon: 'IconTruckDelivery',
  labelIdentifierFieldMetadataUniversalIdentifier: LABEL_FIELD_IDS.orderRequest,
  fields: [
    textField({ universalIdentifier: LABEL_FIELD_IDS.orderRequest, name: 'name', label: 'Order request', icon: 'IconAbc' }),
    textField({ universalIdentifier: 'bd96c036-ff37-426d-8508-423931f0733e', name: 'requestKey', label: 'Request key', icon: 'IconKey', description: 'quotation:<id>:rev:<n>; unique so a retry never creates a second order', isUnique: true }),
    selectField({ universalIdentifier: 'b5739111-b74b-4671-bec7-b10d81c8feb4', name: 'status', label: 'Status', icon: 'IconProgress', options: ORDER_REQUEST_STATUSES, defaultValue: 'PENDING' }),
    rawJsonField({ universalIdentifier: '774eac83-124d-4ac5-bd8f-3f72c8b7b7c5', name: 'payload', label: 'Order payload', icon: 'IconBraces', description: 'Stable quote and line IDs, party, currency, quantities, agreed prices and terms' }),
    textField({ universalIdentifier: 'c8ebbd55-9e77-4c78-956b-5f494a5af456', name: 'acceptedTermsHash', label: 'Accepted terms hash', icon: 'IconFingerprint' }),
    textField({ universalIdentifier: 'd936de4d-875c-479a-ac6f-28f0c8bfd3b9', name: 'erpReference', label: 'ERP reference', icon: 'IconReceipt2' }),
    textField({ universalIdentifier: '15abab62-ff04-47cf-8350-4745e22355da', name: 'decisionNote', label: 'Decision note', icon: 'IconMessage' }),
    dateTimeField({ universalIdentifier: '109ed87f-8d17-4f6a-8bb2-c52ba6393b37', name: 'requestedAt', label: 'Requested at', icon: 'IconClock' }),
    dateTimeField({ universalIdentifier: '0ab712fd-a8d3-4a5b-9d19-7b45663309f9', name: 'decidedAt', label: 'Decided at', icon: 'IconGavel' }),
  ],
});
