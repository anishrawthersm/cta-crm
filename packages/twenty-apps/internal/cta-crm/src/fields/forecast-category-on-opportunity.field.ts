import { defineField, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { selectField } from 'src/constants/field-builders';
import { STANDARD_OBJECT_FIELD_IDS } from 'src/constants/universal-identifiers';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.opportunity.universalIdentifier,
  ...selectField({ universalIdentifier: STANDARD_OBJECT_FIELD_IDS.opportunityForecastCategory, name: 'forecastCategory', label: 'Forecast override', icon: 'IconChartArrows', description: "Owner's forecast category for an open deal; empty means it follows the stage (set through /opportunities/forecast)", options: [['PIPELINE', 'Pipeline', 'gray'], ['BEST_CASE', 'Best case', 'sky'], ['COMMIT', 'Commit', 'green'], ['OMITTED', 'Omitted', 'red']] }),
});
