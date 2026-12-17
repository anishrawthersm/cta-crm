import { defineField, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { dateTimeField } from 'src/constants/field-builders';
import { STANDARD_OBJECT_FIELD_IDS } from 'src/constants/universal-identifiers';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.opportunity.universalIdentifier,
  ...dateTimeField({ universalIdentifier: STANDARD_OBJECT_FIELD_IDS.opportunityForecastSetAt, name: 'forecastSetAt', label: 'Forecast set at', icon: 'IconClock', description: 'When the forecast override was last set or cleared' }),
});
