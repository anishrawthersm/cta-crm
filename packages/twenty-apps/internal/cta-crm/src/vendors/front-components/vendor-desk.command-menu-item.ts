import { defineCommandMenuItem } from 'twenty-sdk/define';

import { VENDOR_UI_IDS } from 'src/vendors/schema/vendor-ui-identifiers';

export default defineCommandMenuItem({
  universalIdentifier: VENDOR_UI_IDS.deskCommand,
  label: 'Vendor desk',
  shortLabel: 'Vendors',
  isPinned: true,
  availabilityType: 'GLOBAL',
  frontComponentUniversalIdentifier: VENDOR_UI_IDS.deskComponent,
});
