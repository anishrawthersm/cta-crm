import { defineField, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { selectField } from 'src/constants/field-builders';
import { STANDARD_OBJECT_FIELD_IDS } from 'src/constants/universal-identifiers';
import { CLOSE_REASONS } from 'src/domain/opportunity-transitions';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.opportunity.universalIdentifier,
  ...selectField({ universalIdentifier: STANDARD_OBJECT_FIELD_IDS.opportunityCloseReason, name: 'closeReason', label: 'Close reason', icon: 'IconQuestionMark', description: 'Why the deal was won or lost; required to close it', options: CLOSE_REASONS.map(([value, label]) => [value, label, value === 'OTHER' ? 'gray' : 'orange'] as const) }),
});
