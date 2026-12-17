import { defineObject } from 'twenty-sdk/define';

import { dateField, dateTimeField, filesField, numberField, selectField, textField } from 'src/constants/field-builders';
import { LABEL_FIELD_IDS, OBJECT_IDS, PRODUCT_DOCUMENT_FIELD_IDS as IDS } from 'src/constants/universal-identifiers';
import { CERTIFICATE_SCHEMES, DOCUMENT_AUDIENCES, PRODUCT_DOCUMENT_STATUSES, PRODUCT_DOCUMENT_TYPES } from 'src/domain/crm-values';

// One record per version. Status changes only through `manage-product-documents`; the daily run expires them.
export default defineObject({
  universalIdentifier: OBJECT_IDS.productDocument,
  nameSingular: 'productDocument',
  namePlural: 'productDocuments',
  labelSingular: 'Product document',
  labelPlural: 'Product documents',
  description: 'COA, MSDS, specification sheet, certificate or TDS for a product, reviewed before a buyer can receive it',
  icon: 'IconFileCertificate',
  labelIdentifierFieldMetadataUniversalIdentifier: LABEL_FIELD_IDS.productDocument,
  fields: [
    textField({ universalIdentifier: LABEL_FIELD_IDS.productDocument, name: 'name', label: 'Document', icon: 'IconAbc' }),
    selectField({ universalIdentifier: IDS.documentType, name: 'documentType', label: 'Type', icon: 'IconFileDescription', options: PRODUCT_DOCUMENT_TYPES }),
    selectField({ universalIdentifier: IDS.certificateScheme, name: 'certificateScheme', label: 'Certificate', icon: 'IconCertificate', options: CERTIFICATE_SCHEMES, description: 'Only for certificates' }),
    textField({ universalIdentifier: IDS.lotNumber, name: 'lotNumber', label: 'Lot or batch', icon: 'IconBarcode', description: 'Required for a COA' }),
    filesField({ universalIdentifier: IDS.file, name: 'file', label: 'File', icon: 'IconPaperclip', maxNumberOfValues: 1 }),
    selectField({ universalIdentifier: IDS.status, name: 'status', label: 'Status', icon: 'IconProgress', options: PRODUCT_DOCUMENT_STATUSES, defaultValue: 'DRAFT' }),
    selectField({ universalIdentifier: IDS.audience, name: 'audience', label: 'Who may receive it', icon: 'IconEye', options: DOCUMENT_AUDIENCES, defaultValue: 'INTERNAL' }),
    dateField({ universalIdentifier: IDS.validUntil, name: 'validUntil', label: 'Valid until', icon: 'IconCalendarDue', description: 'Last valid day (India time); empty means no expiry, except certificates' }),
    numberField({ universalIdentifier: IDS.version, name: 'version', label: 'Version', icon: 'IconVersions' }),
    textField({ universalIdentifier: '6db0d7db-b10d-44ff-a79a-5320a69e028f', name: 'seriesKey', label: 'Series key', icon: 'IconKey', description: '<product id>:<type>:<lot or certificate>; versions of one document share it' }),
    textField({ universalIdentifier: 'e9e5db07-b49b-4b9a-b18f-ab8bebf5d41d', name: 'versionKey', label: 'Version key', icon: 'IconTag', description: '<series key>@<version>', isUnique: true }),
    textField({ universalIdentifier: 'c95af1b9-88f9-4554-a556-3589c6c64aa4', name: 'submittedBy', label: 'Submitted by', icon: 'IconUserUp' }),
    dateTimeField({ universalIdentifier: IDS.submittedAt, name: 'submittedAt', label: 'Submitted at', icon: 'IconClock' }),
    textField({ universalIdentifier: IDS.reviewedBy, name: 'reviewedBy', label: 'Reviewed by', icon: 'IconUserCheck' }),
    dateTimeField({ universalIdentifier: IDS.reviewedAt, name: 'reviewedAt', label: 'Reviewed at', icon: 'IconClockCheck' }),
    textField({ universalIdentifier: '92bf0842-a5b4-47dd-a6fb-b736f682fc77', name: 'approvedHash', label: 'Approved content hash', icon: 'IconFingerprint', description: 'File, type, lot, audience and validity the review covers; any later edit needs a new version' }),
    dateTimeField({ universalIdentifier: '2bd7e64d-1f4f-4bba-bba4-636c370ece39', name: 'supersededAt', label: 'Superseded at', icon: 'IconReplace' }),
    textField({ universalIdentifier: 'c5910b8a-ecb4-485f-b60c-f74355063195', name: 'supersededBy', label: 'Superseded by', icon: 'IconArrowRight', description: 'Version key of the version that replaced it' }),
    textField({ universalIdentifier: '69a4b29c-9f77-437f-a3e0-135c4169ab3c', name: 'statusNote', label: 'Status note', icon: 'IconNotes' }),
    numberField({ universalIdentifier: 'cbed732e-7e89-450b-871b-d186fc14a0af', name: 'stageVersion', label: 'Stage version', icon: 'IconVersions', defaultValue: 1 }),
  ],
});
