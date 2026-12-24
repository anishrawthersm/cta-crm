import { defineView } from 'twenty-sdk/define';

import { buildVendorView } from 'src/vendors/schema/build-vendor-ui';

export default defineView(
  buildVendorView({
    name: 'Approved vendors',
    objectName: 'vendorApproval',
    fields: [
      'vendor',
      'product',
      'category',
      'deliverySite',
      'maxOrderInr',
      'riskTier',
      'validUntil',
    ],
    statuses: ['ACTIVE'],
    sortBy: 'validUntil',
    position: 1,
  }),
);
