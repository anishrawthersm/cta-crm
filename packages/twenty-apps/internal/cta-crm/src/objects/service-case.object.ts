import { defineObject } from 'twenty-sdk/define';

import { dateTimeField, numberField, selectField, textField } from 'src/constants/field-builders';
import { LABEL_FIELD_IDS, OBJECT_IDS, SERVICE_CASE_FIELD_IDS as IDS } from 'src/constants/universal-identifiers';
import { CASE_CATEGORIES, CASE_CHANNELS, CASE_PRIORITIES, CASE_QUEUES, CASE_RESOLUTION_CODES, CASE_STATUSES, SLA_BREACHES } from 'src/domain/crm-values';

// Spec §2.4 case with SLA. Status changes only through `transition-case`; the SLA sweep sets breaches.
export default defineObject({
  universalIdentifier: OBJECT_IDS.serviceCase,
  nameSingular: 'serviceCase',
  namePlural: 'serviceCases',
  labelSingular: 'Case',
  labelPlural: 'Cases',
  description: 'Customer service case in a shared queue, with business-hours SLA targets',
  icon: 'IconLifebuoy',
  labelIdentifierFieldMetadataUniversalIdentifier: LABEL_FIELD_IDS.serviceCase,
  fields: [
    textField({ universalIdentifier: LABEL_FIELD_IDS.serviceCase, name: 'name', label: 'Subject', icon: 'IconAbc' }),
    textField({ universalIdentifier: IDS.caseKey, name: 'caseKey', label: 'Case key', icon: 'IconKey', description: 'Source message or thread key; unique so a redelivered email opens one case', isUnique: true }),
    selectField({ universalIdentifier: IDS.status, name: 'status', label: 'Status', icon: 'IconProgress', options: CASE_STATUSES, defaultValue: 'NEW' }),
    selectField({ universalIdentifier: IDS.priority, name: 'priority', label: 'Priority', icon: 'IconFlag', options: CASE_PRIORITIES, defaultValue: 'NORMAL' }),
    selectField({ universalIdentifier: IDS.category, name: 'category', label: 'Category', icon: 'IconCategory', options: CASE_CATEGORIES, defaultValue: 'OTHER' }),
    selectField({ universalIdentifier: IDS.queue, name: 'queue', label: 'Queue', icon: 'IconInbox', options: CASE_QUEUES, defaultValue: 'INTAKE' }),
    textField({ universalIdentifier: IDS.assignedTo, name: 'assignedTo', label: 'Assigned to', icon: 'IconUser', description: 'Workspace member handling the case' }),
    textField({ universalIdentifier: 'dd2a3e4d-4f1b-4d62-9a4c-1f53c58c1a10', name: 'description', label: 'Description', icon: 'IconFileText' }),
    selectField({ universalIdentifier: 'f1c6a1e2-7b0e-4bb7-9d55-58c7c0b0c201', name: 'sourceChannel', label: 'Channel', icon: 'IconMessages', options: CASE_CHANNELS, defaultValue: 'EMAIL' }),
    textField({ universalIdentifier: '6b7a3f5a-2b44-4a1b-8a8e-0b1f6c2f7a31', name: 'sourceReference', label: 'Source reference', icon: 'IconLink', description: 'Message-ID or provider reference of the first message' }),
    textField({ universalIdentifier: '0f8d33c1-6c1d-4e4a-9a71-1f0a2e5d9b42', name: 'slaPolicyVersion', label: 'SLA policy', icon: 'IconClockCheck' }),
    dateTimeField({ universalIdentifier: IDS.firstResponseDueAt, name: 'firstResponseDueAt', label: 'First response due', icon: 'IconAlarm' }),
    dateTimeField({ universalIdentifier: IDS.resolutionDueAt, name: 'resolutionDueAt', label: 'Resolution due', icon: 'IconCalendarDue' }),
    dateTimeField({ universalIdentifier: '2a6d5b3e-91d4-4c8a-b1f2-3e4d5c6b7a53', name: 'firstRespondedAt', label: 'First responded at', icon: 'IconMessageReply' }),
    dateTimeField({ universalIdentifier: '3b7e6c4f-a2e5-4d9b-82a3-4f5e6d7c8b64', name: 'resolvedAt', label: 'Resolved at', icon: 'IconCircleCheck' }),
    dateTimeField({ universalIdentifier: '4c8f7d5a-b3f6-4eac-93b4-5a6f7e8d9c75', name: 'closedAt', label: 'Closed at', icon: 'IconLock' }),
    dateTimeField({ universalIdentifier: '5d9a8e6b-c4a7-4fbd-a4c5-6b7a8f9e0d86', name: 'slaPausedAt', label: 'SLA paused at', icon: 'IconPlayerPause' }),
    numberField({ universalIdentifier: '6eab9f7c-d5b8-40ce-b5d6-7c8b9a0f1e97', name: 'slaPausedMinutes', label: 'SLA paused (business minutes)', icon: 'IconHourglass' }),
    selectField({ universalIdentifier: IDS.slaBreach, name: 'slaBreach', label: 'SLA', icon: 'IconAlertTriangle', options: SLA_BREACHES, defaultValue: 'NONE' }),
    dateTimeField({ universalIdentifier: '7fbc0a8d-e6c9-41df-86e7-8d9c0b1a2fa8', name: 'escalatedAt', label: 'Escalated at', icon: 'IconArrowUpCircle' }),
    selectField({ universalIdentifier: '80cd1b9e-f7da-42e0-97f8-9e0d1c2b3ab9', name: 'resolutionCode', label: 'Resolution', icon: 'IconChecklist', options: CASE_RESOLUTION_CODES }),
    numberField({ universalIdentifier: '91de2caf-08eb-43f1-a809-af1e2d3c4bca', name: 'reopenCount', label: 'Times reopened', icon: 'IconRepeat', defaultValue: 0 }),
    numberField({ universalIdentifier: 'a2ef3db0-19fc-4402-b91a-b02f3e4d5cdb', name: 'stageVersion', label: 'Version', icon: 'IconVersions', defaultValue: 1 }),
  ],
});
