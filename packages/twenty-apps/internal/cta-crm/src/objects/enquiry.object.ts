import { defineObject } from 'twenty-sdk/define';

import {
  dateTimeField,
  linksField,
  numberField,
  numericField,
  selectField,
  textField,
} from 'src/constants/field-builders';
import { ENQUIRY_FIELD_IDS, LABEL_FIELD_IDS, OBJECT_IDS } from 'src/constants/universal-identifiers';
import {
  ENQUIRY_CLASSIFICATIONS,
  ENQUIRY_SOURCES,
  ENQUIRY_STATUSES,
  QUANTITY_UNITS,
} from 'src/domain/crm-values';

// The spec's Lead: an inbound buyer request that converts at most once.
export default defineObject({
  universalIdentifier: OBJECT_IDS.enquiry,
  nameSingular: 'enquiry',
  namePlural: 'enquiries',
  labelSingular: 'Enquiry',
  labelPlural: 'Enquiries',
  description: 'Inbound buyer enquiry (lead) from a portal, website, email or referral',
  icon: 'IconInbox',
  labelIdentifierFieldMetadataUniversalIdentifier: LABEL_FIELD_IDS.enquiry,
  fields: [
    textField({ universalIdentifier: LABEL_FIELD_IDS.enquiry, name: 'name', label: 'Subject', icon: 'IconAbc' }),
    selectField({ universalIdentifier: '4818012a-7d24-4e85-a96a-265ae98a1bd2', name: 'status', label: 'Status', icon: 'IconProgress', options: ENQUIRY_STATUSES, defaultValue: 'NEW' }),
    selectField({ universalIdentifier: '820e0217-6e0d-48e1-af77-6ac7ad16bc11', name: 'classification', label: 'Classification', icon: 'IconTags', options: ENQUIRY_CLASSIFICATIONS }),
    numericField({ universalIdentifier: 'ca335512-d0e8-4cca-9dea-59e4e96ef43f', name: 'quantity', label: 'Quantity', icon: 'IconNumber' }),
    selectField({ universalIdentifier: 'ffd89c61-1154-489d-8fb3-edae7d8af530', name: 'quantityUnit', label: 'Unit', icon: 'IconRuler', options: QUANTITY_UNITS }),
    numericField({ universalIdentifier: '2cb285cb-20df-4d06-acf3-b3f9701afc57', name: 'quantityKg', label: 'Quantity (kg)', icon: 'IconScale', description: 'Normalised from quantity and unit' }),
    textField({ universalIdentifier: '3d1d41af-449b-4512-aa6e-1a88f3f92e85', name: 'productSpec', label: 'Requested spec', icon: 'IconFlask', description: 'Spec as the buyer wrote it' }),
    textField({ universalIdentifier: 'cc11c0f0-b324-420c-8402-29eeb31d2c08', name: 'destination', label: 'Destination', icon: 'IconWorld' }),
    selectField({ universalIdentifier: 'baf69587-3d21-4594-8c69-e14aeb13c1af', name: 'source', label: 'Source', icon: 'IconSitemap', options: ENQUIRY_SOURCES }),
    dateTimeField({ universalIdentifier: 'a58d30fa-8c9b-46d8-a3a0-53c25f6c9537', name: 'receivedAt', label: 'Received at', icon: 'IconCalendarEvent' }),
    linksField({ universalIdentifier: '1e665b48-45cc-41e8-9a9e-0a0f2e71fa1d', name: 'rawEmailLink', label: 'Original email', icon: 'IconMail' }),
    textField({ universalIdentifier: 'ff604d39-cc8c-435a-a557-c7a78c8a5954', name: 'dedupeKey', label: 'Dedupe key', icon: 'IconFingerprint', description: 'Buyer + product + quantity key used to spot resends' }),
    dateTimeField({ universalIdentifier: '3fb28855-b931-4265-afba-16b8b0a9536d', name: 'convertedAt', label: 'Converted at', icon: 'IconCircleCheck' }),
    textField({ universalIdentifier: '94d1bc03-7045-4ee3-a7aa-f4da3b544333', name: 'sourceMessageId', label: 'Source message ID', icon: 'IconMail', description: 'Message-ID of the email this enquiry came from; unique so an email is recorded once', isUnique: true }),
    textField({ universalIdentifier: '2fcf9de6-4c8e-4228-8b36-eb7dc58bb7b8', name: 'senderEmail', label: 'Sender email', icon: 'IconAt' }),
    textField({ universalIdentifier: 'a3c598d4-78a9-447b-96f9-cf43a8f9ee04', name: 'bodyExcerpt', label: 'Email excerpt', icon: 'IconAlignLeft' }),
    textField({ universalIdentifier: '9517fa22-0223-4f54-bdfc-62a926dd4778', name: 'classificationReason', label: 'Why classified', icon: 'IconBulb' }),
    numberField({ universalIdentifier: '6e9d3956-8931-433a-b372-a482101ec264', name: 'stageVersion', label: 'Stage version', icon: 'IconVersions', defaultValue: 1, description: 'Incremented by every guarded status change' }),
    textField({ universalIdentifier: ENQUIRY_FIELD_IDS.assignedTo, name: 'assignedTo', label: 'Assigned to', icon: 'IconUsers', description: 'Sales owner; routing never changes a name set by hand' }),
    textField({ universalIdentifier: ENQUIRY_FIELD_IDS.assignmentReason, name: 'assignmentReason', label: 'Why assigned', icon: 'IconBulb' }),
    dateTimeField({ universalIdentifier: ENQUIRY_FIELD_IDS.assignedAt, name: 'assignedAt', label: 'Assigned at', icon: 'IconCalendarEvent' }),
    textField({ universalIdentifier: ENQUIRY_FIELD_IDS.utmSource, name: 'utmSource', label: 'Campaign source', icon: 'IconSpeakerphone', description: 'utm_source of a website or partner enquiry' }),
    textField({ universalIdentifier: ENQUIRY_FIELD_IDS.utmMedium, name: 'utmMedium', label: 'Campaign medium', icon: 'IconSpeakerphone', description: 'utm_medium' }),
    textField({ universalIdentifier: ENQUIRY_FIELD_IDS.utmCampaign, name: 'utmCampaign', label: 'Campaign name', icon: 'IconSpeakerphone', description: 'utm_campaign' }),
    textField({ universalIdentifier: ENQUIRY_FIELD_IDS.pageUrl, name: 'pageUrl', label: 'Form page', icon: 'IconWorldWww', description: 'Page the form was sent from, without its query string' }),
    textField({ universalIdentifier: ENQUIRY_FIELD_IDS.referrerUrl, name: 'referrerUrl', label: 'Referrer page', icon: 'IconArrowBack', description: 'Page the visitor came from, without its query string' }),
    textField({ universalIdentifier: ENQUIRY_FIELD_IDS.consentRecord, name: 'consentRecord', label: 'Marketing consent', icon: 'IconShieldCheck', description: 'What the form recorded; the consent ledger in the CTA engine is the record used for sending' }),
  ],
});
