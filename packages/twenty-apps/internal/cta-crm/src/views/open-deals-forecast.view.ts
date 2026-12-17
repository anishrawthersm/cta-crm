import { defineView, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS, ViewFilterOperand } from 'twenty-sdk/define';

import { STANDARD_OBJECT_FIELD_IDS as FIELDS, VIEW_IDS } from 'src/constants/universal-identifiers';

const OPPORTUNITY = STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.opportunity;

// Open deals with what the forecast reads: stage, amount, close date, owner and any override.
export default defineView({
  universalIdentifier: VIEW_IDS.openDealsForecast,
  name: 'Open deals forecast',
  objectUniversalIdentifier: OPPORTUNITY.universalIdentifier,
  icon: 'IconChartArrows',
  position: 1,
  fields: [
    OPPORTUNITY.fields.name.universalIdentifier,
    OPPORTUNITY.fields.stage.universalIdentifier,
    OPPORTUNITY.fields.amount.universalIdentifier,
    OPPORTUNITY.fields.closeDate.universalIdentifier,
    FIELDS.opportunitySalesOwner,
    FIELDS.opportunityForecastCategory,
    FIELDS.opportunityForecastSetBy,
  ].map((fieldMetadataUniversalIdentifier, position) => ({
    universalIdentifier: `4c7e9a2b-6d1f-4e3a-8b5c-${String(position).padStart(12, '0')}`,
    fieldMetadataUniversalIdentifier,
    position,
    isVisible: true,
    size: position === 0 ? 280 : 160,
  })),
  filters: [
    { universalIdentifier: '5d8fab3c-7e2a-4f4b-9c6d-1e2f3a4b5c6d', fieldMetadataUniversalIdentifier: FIELDS.opportunityCloseOutcome, operand: ViewFilterOperand.IS_EMPTY, value: '' },
  ],
});
