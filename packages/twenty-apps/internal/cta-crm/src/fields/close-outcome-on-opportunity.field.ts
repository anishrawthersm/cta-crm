import { defineField, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { selectField } from 'src/constants/field-builders';
import { STANDARD_OBJECT_FIELD_IDS } from 'src/constants/universal-identifiers';

export default defineField({
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.opportunity.universalIdentifier,
  ...selectField({ universalIdentifier: STANDARD_OBJECT_FIELD_IDS.opportunityCloseOutcome, name: 'closeOutcome', label: 'Outcome', icon: 'IconFlag', description: 'Won or lost, set by the deal transition; empty while the deal is open', options: [['WON', 'Won', 'green'], ['LOST', 'Lost', 'red']] }),
});
