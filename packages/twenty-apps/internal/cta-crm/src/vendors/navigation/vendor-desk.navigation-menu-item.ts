import {
  defineNavigationMenuItem,
  NavigationMenuItemType,
} from 'twenty-sdk/define';

import {
  menuItemId,
  VENDOR_UI_IDS,
} from 'src/vendors/schema/vendor-ui-identifiers';

export default defineNavigationMenuItem({
  universalIdentifier: menuItemId('desk'),
  name: 'Vendor desk',
  icon: 'IconChecklist',
  position: 0,
  type: NavigationMenuItemType.PAGE_LAYOUT,
  pageLayoutUniversalIdentifier: VENDOR_UI_IDS.deskPage,
  folderUniversalIdentifier: VENDOR_UI_IDS.menuFolder,
});
