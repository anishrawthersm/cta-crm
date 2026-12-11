import { defineObject } from 'twenty-sdk/define';

import { numericField, selectField, textField } from 'src/constants/field-builders';
import { LABEL_FIELD_IDS, OBJECT_IDS } from 'src/constants/universal-identifiers';
import { MANUFACTURING_JOB_STATUSES } from 'src/domain/crm-values';

export default defineObject({
  universalIdentifier: OBJECT_IDS.manufacturingJob,
  nameSingular: 'manufacturingJob',
  namePlural: 'manufacturingJobs',
  labelSingular: 'Contract manufacturing job',
  labelPlural: 'Contract manufacturing jobs',
  description: 'Contract manufacturing or job-work batch for a client',
  icon: 'IconBuildingFactory2',
  labelIdentifierFieldMetadataUniversalIdentifier: LABEL_FIELD_IDS.manufacturingJob,
  fields: [
    textField({ universalIdentifier: LABEL_FIELD_IDS.manufacturingJob, name: 'name', label: 'Job', icon: 'IconAbc' }),
    numericField({ universalIdentifier: '4b6b848f-aad7-4bfb-ae90-2216067db192', name: 'batchSizeKg', label: 'Batch size (kg)', icon: 'IconScale' }),
    selectField({ universalIdentifier: '0c1bfe63-b843-48bd-ae08-ea66836a85a9', name: 'status', label: 'Status', icon: 'IconProgress', options: MANUFACTURING_JOB_STATUSES, defaultValue: 'ENQUIRY' }),
  ],
});
