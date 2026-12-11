import { defineApplication, FieldType } from 'twenty-sdk/define';

import { APPLICATION_UNIVERSAL_IDENTIFIER, APPLICATION_VARIABLE_IDS } from 'src/constants/universal-identifiers';

export default defineApplication({
  universalIdentifier: APPLICATION_UNIVERSAL_IDENTIFIER,
  displayName: 'CTA CRM',
  description:
    'Central Trade Agency data model: products, enquiries, quotations, supplier quotes, contract manufacturing jobs and activities',
  applicationVariables: {
    CTA_QUOTE_APPROVAL_THRESHOLD_INR: {
      universalIdentifier: APPLICATION_VARIABLE_IDS.quoteApprovalThresholdInr,
      label: 'Quote approval threshold (INR)',
      description:
        'Quotes worth this much or more must be approved before sending. 0 means every quote needs approval (the default until Anish sets a value).',
      isSecret: false,
      type: FieldType.NUMBER,
      value: 0,
    },
    CTA_FX_RATES_TO_INR: {
      universalIdentifier: APPLICATION_VARIABLE_IDS.fxRatesToInr,
      label: 'FX rates to INR (JSON)',
      description: 'Operator-maintained rates used to value quotes, e.g. {"USD": 84, "EUR": 91}. A currency without a rate always needs approval.',
      isSecret: false,
      type: FieldType.TEXT,
      value: '{}',
    },
    CTA_SERVICE_HOLIDAYS: {
      universalIdentifier: APPLICATION_VARIABLE_IDS.serviceHolidays,
      label: 'Service holidays (JSON)',
      description: 'Local dates with no service hours, e.g. ["2027-01-26", "2027-08-15"]. SLA clocks skip them.',
      isSecret: false,
      type: FieldType.TEXT,
      value: '[]',
    },
  },
});
