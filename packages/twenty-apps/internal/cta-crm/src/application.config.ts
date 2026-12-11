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
    CTA_INTERNAL_API_URL: {
      universalIdentifier: APPLICATION_VARIABLE_IDS.internalApiUrl,
      label: 'CTA send gateway URL',
      description: 'Base URL of the twenty-cta ingress (e.g. http://cta-ingress:3010). Empty = sequence emails become manual tasks.',
      isSecret: false,
      type: FieldType.TEXT,
      value: '',
    },
    CTA_INTERNAL_API_TOKEN: {
      universalIdentifier: APPLICATION_VARIABLE_IDS.internalApiToken,
      label: 'CTA send gateway token',
      description: 'Same value as CTA_INTERNAL_API_TOKEN on the twenty-cta ingress.',
      isSecret: true,
      type: FieldType.TEXT,
    },
    CTA_INTERNAL_WORKSPACE_ID: {
      universalIdentifier: APPLICATION_VARIABLE_IDS.internalWorkspaceId,
      label: 'Workspace ID for the send gateway',
      description: 'This Twenty workspace ID, as used for twenty-cta tenant scoping.',
      isSecret: false,
      type: FieldType.TEXT,
      value: '',
    },
    CTA_SEQUENCE_SENDER_CONNECTION_ID: {
      universalIdentifier: APPLICATION_VARIABLE_IDS.sequenceSenderConnectionId,
      label: 'Sequence sender connection',
      description: 'twenty-cta sender connection used for sequence emails (an ESP for marketing steps).',
      isSecret: false,
      type: FieldType.TEXT,
      value: '',
    },
    CTA_DIGEST_RECIPIENTS: {
      universalIdentifier: APPLICATION_VARIABLE_IDS.digestRecipients,
      label: 'Daily digest recipients',
      description: 'Comma-separated CTA addresses that get the daily digest by email. Empty sends nothing; non-CTA addresses are refused.',
      isSecret: false,
      type: FieldType.TEXT,
      value: '',
    },
    CTA_ROUTING_RULES: {
      universalIdentifier: APPLICATION_VARIABLE_IDS.routingRules,
      label: 'Enquiry routing rules',
      description: 'JSON: sales owners and the rules that assign new enquiries to them. Empty leaves enquiries unassigned. See docs/cta/guides/enquiry-routing.md.',
      isSecret: false,
      type: FieldType.TEXT,
      value: '',
    },
    CTA_DIGEST_SENDER_CONNECTION_ID: {
      universalIdentifier: APPLICATION_VARIABLE_IDS.digestSenderConnectionId,
      label: 'Digest sender connection',
      description: 'twenty-cta sender connection for the digest (a CTA mailbox such as info@). Its live-send switch still decides.',
      isSecret: false,
      type: FieldType.TEXT,
      value: '',
    },
    CTA_COMMAND_AI_ENABLED: {
      universalIdentifier: APPLICATION_VARIABLE_IDS.commandAiEnabled,
      label: 'Use AI to understand commands',
      description: 'true (default) sends commands to the CTA AI gateway when it is set up; false uses the built-in rules and menu only.',
      isSecret: false,
      type: FieldType.TEXT,
      value: 'true',
    },
    CTA_REORDER_CYCLE_DAYS: {
      universalIdentifier: APPLICATION_VARIABLE_IDS.reorderCycleDays,
      label: 'Reorder cycle (days)',
      description: 'An accepted order becomes a renewal opportunity this many days later, less 14 days lead.',
      isSecret: false,
      type: FieldType.NUMBER,
      value: 90,
    },
  },
});
