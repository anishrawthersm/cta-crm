import {
  defineNavigationMenuItem,
  NavigationMenuItemType,
} from 'twenty-sdk/define';

import { VENDOR_UI_IDS } from 'src/vendors/schema/vendor-ui-identifiers';

export default defineNavigationMenuItem({
  universalIdentifier: VENDOR_UI_IDS.menuFolder,
  name: 'Vendor management',
  icon: 'IconBuildingStore',
  position: 1,
  type: NavigationMenuItemType.FOLDER,
});
