import { defineField, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { dateTimeField } from 'src/constants/field-builders';
import { STANDARD_OBJECT_FIELD_IDS } from 'src/constants/universal-identifiers';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.opportunity.universalIdentifier,
  ...dateTimeField({ universalIdentifier: STANDARD_OBJECT_FIELD_IDS.opportunityClosedAt, name: 'closedAt', label: 'Closed at', icon: 'IconCalendarCheck', description: 'When the deal was marked won or lost; counts toward that month for quota' }),
});
