import { definePageLayout, PageLayoutTabLayoutMode } from 'twenty-sdk/define';

import { vendorIdentifier } from 'src/vendors/schema/vendor-identifiers';
import { VENDOR_UI_IDS } from 'src/vendors/schema/vendor-ui-identifiers';

export default definePageLayout({
  universalIdentifier: VENDOR_UI_IDS.deskPage,
  name: 'Vendor desk',
  type: 'STANDALONE_PAGE',
  tabs: [
    {
      universalIdentifier: vendorIdentifier('ui:desk-page-tab'),
      title: 'Vendor desk',
      position: 0,
      icon: 'IconChecklist',
      layoutMode: PageLayoutTabLayoutMode.VERTICAL_LIST,
      widgets: [
        {
          universalIdentifier: vendorIdentifier('ui:desk-page-widget'),
          title: 'Vendor desk',
          type: 'FRONT_COMPONENT',
          heightBehavior: 'TAB_VIEWPORT',
          configuration: {
            configurationType: 'FRONT_COMPONENT',
            frontComponentUniversalIdentifier: VENDOR_UI_IDS.deskComponent,
          },
        },
      ],
    },
  ],
});
