import { defineField, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { textField } from 'src/constants/field-builders';
import { STANDARD_OBJECT_FIELD_IDS } from 'src/constants/universal-identifiers';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.opportunity.universalIdentifier,
  ...textField({ universalIdentifier: STANDARD_OBJECT_FIELD_IDS.opportunitySourceEnquiryKey, name: 'sourceEnquiryKey', label: 'Source enquiry key', icon: 'IconKey', description: 'Enquiry ID this opportunity was converted from; unique so an enquiry converts once', isUnique: true }),
});
