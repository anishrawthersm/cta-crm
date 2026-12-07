import { defineObject } from 'twenty-sdk/define';

import { dateTimeField, rawJsonField, textField } from 'src/constants/field-builders';
import { LABEL_FIELD_IDS, OBJECT_IDS } from 'src/constants/universal-identifiers';

// Spec §3 MergeRecord: who merged what, with the identifiers of the merged-away records.
export default defineObject({
  universalIdentifier: OBJECT_IDS.mergeAudit,
  nameSingular: 'mergeAudit',
  namePlural: 'mergeAudits',
  labelSingular: 'Merge audit',
  labelPlural: 'Merge audits',
  description: 'Audit entry for a record merge',
  icon: 'IconGitMerge',
  labelIdentifierFieldMetadataUniversalIdentifier: LABEL_FIELD_IDS.mergeAudit,
  fields: [
    textField({ universalIdentifier: LABEL_FIELD_IDS.mergeAudit, name: 'name', label: 'Merge', icon: 'IconAbc' }),
    textField({ universalIdentifier: 'd2581ed4-f51f-48a0-99fc-7eb97b045093', name: 'objectName', label: 'Object', icon: 'IconCube' }),
    textField({ universalIdentifier: 'c34fd0b0-ae7a-43fa-9ff1-3e385ddd5f9d', name: 'survivorId', label: 'Surviving record ID', icon: 'IconId' }),
    rawJsonField({ universalIdentifier: 'df4ebc78-4ffb-4c75-9e8f-96a1bd8faca9', name: 'mergedRecordIds', label: 'Merged record IDs', icon: 'IconList' }),
    rawJsonField({ universalIdentifier: 'd8d85e67-cb58-4e59-a454-d6fc53b2fead', name: 'preservedIdentifiers', label: 'Preserved identifiers', icon: 'IconFingerprint', description: 'Names, domains, GSTINs and emails of every merged record' }),
    textField({ universalIdentifier: 'e5cd3ddd-edf3-45dd-a0ce-58c21a4f607a', name: 'actor', label: 'Actor', icon: 'IconUser' }),
    textField({ universalIdentifier: '549c3ab2-8ab1-4ca7-b1f5-62e0031c0cea', name: 'reason', label: 'Reason', icon: 'IconMessage' }),
    dateTimeField({ universalIdentifier: 'e8583d59-91af-40e7-a479-c89f8f7827ce', name: 'mergedAt', label: 'Merged at', icon: 'IconClock' }),
  ],
});
