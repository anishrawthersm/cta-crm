import { defineObject } from 'twenty-sdk/define';

import { dateTimeField, rawJsonField, selectField, textField } from 'src/constants/field-builders';
import { LABEL_FIELD_IDS, OBJECT_IDS } from 'src/constants/universal-identifiers';
import { EMAIL_CAMPAIGN_STATUSES } from 'src/domain/crm-values';

// A template version, a list, a sender and a schedule, approved together as one hash.
export default defineObject({
  universalIdentifier: OBJECT_IDS.emailCampaign,
  nameSingular: 'emailCampaign',
  namePlural: 'emailCampaigns',
  labelSingular: 'Email campaign',
  labelPlural: 'Email campaigns',
  description: 'Price lists and product notes to a list or segment; needs approval, and any later change needs approval again',
  icon: 'IconSpeakerphone',
  labelIdentifierFieldMetadataUniversalIdentifier: LABEL_FIELD_IDS.emailCampaign,
  fields: [
    textField({ universalIdentifier: LABEL_FIELD_IDS.emailCampaign, name: 'name', label: 'Name', icon: 'IconAbc' }),
    selectField({ universalIdentifier: '2dcd1bb6-4c73-4583-9970-34943c8120f7', name: 'status', label: 'Status', icon: 'IconProgress', options: EMAIL_CAMPAIGN_STATUSES, defaultValue: 'DRAFT' }),
    textField({ universalIdentifier: '8de9572f-bae0-406f-aeb2-bea86659480e', name: 'templateVersionKey', label: 'Template version', icon: 'IconMailCode', description: 'A published version key, e.g. price-list@2' }),
    textField({ universalIdentifier: 'b47ee0c6-8bcf-4861-95cc-596e473cdf0e', name: 'listKey', label: 'Contact list', icon: 'IconListDetails', description: 'List key of a contact list or segment' }),
    textField({ universalIdentifier: '2e5fcedc-76c2-4dca-9fb0-f25597700482', name: 'senderConnectionId', label: 'Sender connection', icon: 'IconSend', description: 'CTA send gateway sender (an ESP); empty uses CTA_CAMPAIGN_SENDER_CONNECTION_ID' }),
    dateTimeField({ universalIdentifier: '357f1373-ac1f-43a7-a8b2-5e5c5d0abeaf', name: 'scheduledAt', label: 'Send at', icon: 'IconCalendarTime', description: 'Empty sends at the next run after approval' }),
    textField({ universalIdentifier: '0946d6e7-1a34-41c3-a611-a031149372aa', name: 'approvalHash', label: 'Approval hash', icon: 'IconFingerprint' }),
    textField({ universalIdentifier: '08e9be78-1174-4b54-95e5-8f7515cf1530', name: 'approvedBy', label: 'Approved by', icon: 'IconUserCheck' }),
    dateTimeField({ universalIdentifier: '2efcfd89-8e0b-4bf5-860c-bc048fb8a191', name: 'approvedAt', label: 'Approved at', icon: 'IconClock' }),
    dateTimeField({ universalIdentifier: 'fe83ab73-bbae-42e8-8e18-d70ebaa0b3ff', name: 'queuedAt', label: 'Queued at', icon: 'IconClockPlay' }),
    rawJsonField({ universalIdentifier: '332a7f0a-9581-4115-99e8-5d56d8d65121', name: 'sendSummary', label: 'Send summary', icon: 'IconReport', description: 'Queued, skipped by reason and flagged empty merge fields' }),
    textField({ universalIdentifier: '56b16047-ae3b-46a5-959e-192b229d7263', name: 'statusNote', label: 'Status note', icon: 'IconInfoCircle' }),
  ],
});
