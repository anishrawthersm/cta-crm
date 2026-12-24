import { defineNavigationMenuItem } from 'twenty-sdk/define';

import { buildVendorMenuItem } from 'src/vendors/schema/build-vendor-ui';

export default defineNavigationMenuItem(
  buildVendorMenuItem('vendorApproval', 2),
);
