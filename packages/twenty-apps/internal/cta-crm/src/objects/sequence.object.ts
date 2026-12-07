import { defineObject } from 'twenty-sdk/define';

import { dateTimeField, numberField, rawJsonField, selectField, textField } from 'src/constants/field-builders';
import { LABEL_FIELD_IDS, OBJECT_IDS } from 'src/constants/universal-identifiers';
import { SEQUENCE_STATUSES } from 'src/domain/crm-values';

// Spec §2.3 seller sequence, one record per version. Published versions are frozen by specHash.
export default defineObject({
  universalIdentifier: OBJECT_IDS.sequence,
  nameSingular: 'sequence',
  namePlural: 'sequences',
  labelSingular: 'Sequence',
  labelPlural: 'Sequences',
  description: 'Versioned outreach sequence: email, task, wait and branch steps with stop rules',
  icon: 'IconListNumbers',
  labelIdentifierFieldMetadataUniversalIdentifier: LABEL_FIELD_IDS.sequence,
  fields: [
    textField({ universalIdentifier: LABEL_FIELD_IDS.sequence, name: 'name', label: 'Name', icon: 'IconAbc' }),
    textField({ universalIdentifier: '52ef57c4-1a7a-4de1-9f92-f1e65bc4a3c9', name: 'sequenceKey', label: 'Sequence key', icon: 'IconKey' }),
    numberField({ universalIdentifier: '1772b26f-b6e1-4279-9851-37b3f25e76b5', name: 'version', label: 'Version', icon: 'IconVersions', defaultValue: 1 }),
    textField({ universalIdentifier: '9c5b5138-1b33-445f-9577-0d48e350b699', name: 'versionKey', label: 'Version key', icon: 'IconTag', description: '<sequenceKey>@<version>', isUnique: true }),
    selectField({ universalIdentifier: 'bfdc996f-b26e-4f62-81fc-e2bdd2b11cc5', name: 'status', label: 'Status', icon: 'IconProgress', options: SEQUENCE_STATUSES, defaultValue: 'DRAFT' }),
    rawJsonField({ universalIdentifier: 'b64cb3a9-4a72-4695-a596-c1d0f7ce1b37', name: 'steps', label: 'Steps', icon: 'IconBraces', description: 'Ordered steps: email, task, wait, branch (forward only)' }),
    textField({ universalIdentifier: '76316575-966a-4562-9cf4-07c1eed6b36f', name: 'specHash', label: 'Published spec hash', icon: 'IconFingerprint' }),
    dateTimeField({ universalIdentifier: '5f606ba6-2004-44e3-84ce-cef121a0a154', name: 'publishedAt', label: 'Published at', icon: 'IconClock' }),
    textField({ universalIdentifier: 'c9c62b0f-d459-450c-87fc-b5d862f1ef44', name: 'publishedBy', label: 'Published by', icon: 'IconUser' }),
  ],
});
