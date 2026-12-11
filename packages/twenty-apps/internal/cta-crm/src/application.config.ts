import { defineApplication } from 'twenty-sdk/define';

import { APPLICATION_UNIVERSAL_IDENTIFIER } from 'src/constants/universal-identifiers';

export default defineApplication({
  universalIdentifier: APPLICATION_UNIVERSAL_IDENTIFIER,
  displayName: 'CTA CRM',
  description:
    'Central Trade Agency data model: products, enquiries, quotations, supplier quotes, contract manufacturing jobs and activities',
});
