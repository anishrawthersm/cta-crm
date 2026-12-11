import { defineObject } from 'twenty-sdk/define';

import { dateTimeField, rawJsonField, selectField, textField } from 'src/constants/field-builders';
import { LABEL_FIELD_IDS, OBJECT_IDS } from 'src/constants/universal-identifiers';
import { ENROLLMENT_STATUSES } from 'src/domain/crm-values';

// One person in one pinned sequence version; history records each step and why branches went their way.
export default defineObject({
  universalIdentifier: OBJECT_IDS.sequenceEnrollment,
  nameSingular: 'sequenceEnrollment',
  namePlural: 'sequenceEnrollments',
  labelSingular: 'Sequence enrollment',
  labelPlural: 'Sequence enrollments',
  description: 'A contact moving through one published sequence version',
  icon: 'IconRoute',
  labelIdentifierFieldMetadataUniversalIdentifier: LABEL_FIELD_IDS.sequenceEnrollment,
  fields: [
    textField({ universalIdentifier: LABEL_FIELD_IDS.sequenceEnrollment, name: 'name', label: 'Name', icon: 'IconAbc' }),
    textField({ universalIdentifier: '898755b1-3dc1-4731-a3fc-891efc24fc5a', name: 'enrollmentKey', label: 'Enrollment key', icon: 'IconKey', isUnique: true }),
    textField({ universalIdentifier: '97a6fd87-7082-4641-a153-dae0cea1aa21', name: 'sequenceVersionKey', label: 'Sequence version', icon: 'IconTag' }),
    textField({ universalIdentifier: '9f5b08fe-b186-4b05-a03a-86dfac86d2b8', name: 'specHash', label: 'Pinned spec hash', icon: 'IconFingerprint' }),
    textField({ universalIdentifier: '98556c37-29d1-4efa-ae04-c2de2743c00b', name: 'personId', label: 'Person ID', icon: 'IconUser' }),
    textField({ universalIdentifier: '4099ed7e-434b-4fbe-989f-40ed59f9a2ea', name: 'companyId', label: 'Company ID', icon: 'IconBuildingSkyscraper' }),
    selectField({ universalIdentifier: 'd42ded98-619b-4438-841f-7164eae45a34', name: 'status', label: 'Status', icon: 'IconProgress', options: ENROLLMENT_STATUSES, defaultValue: 'ACTIVE' }),
    textField({ universalIdentifier: '4643bb67-1421-4665-9012-90d2d95af6ee', name: 'currentStepId', label: 'Current step', icon: 'IconStepInto' }),
    dateTimeField({ universalIdentifier: 'e82e88ba-fb56-47f4-a607-4cdb62ff9797', name: 'nextStepAt', label: 'Next step at', icon: 'IconClock' }),
    dateTimeField({ universalIdentifier: '3dd41e80-f9d4-4796-bd7f-ebd94ccbb44b', name: 'enrolledAt', label: 'Enrolled at', icon: 'IconCalendarPlus' }),
    textField({ universalIdentifier: '068bdc50-4094-4d4b-905a-a10eb6e712ef', name: 'enrolledBy', label: 'Enrolled by', icon: 'IconUser' }),
    textField({ universalIdentifier: '337065fa-b50a-42c4-9d22-66e07221ba30', name: 'stopReason', label: 'Stop reason', icon: 'IconHandStop' }),
    rawJsonField({ universalIdentifier: 'c7fadf01-4bf4-4055-a340-fcd4f388da2a', name: 'history', label: 'History', icon: 'IconHistory' }),
  ],
});
