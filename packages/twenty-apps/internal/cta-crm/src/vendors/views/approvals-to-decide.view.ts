import { defineView } from 'twenty-sdk/define';

import { buildVendorView } from 'src/vendors/schema/build-vendor-ui';

export default defineView(
  buildVendorView({
    name: 'Approvals to decide',
    objectName: 'vendorApproval',
    fields: [
      'vendor',
      'product',
      'riskTier',
      'maxOrderInr',
      'submittedAt',
      'decideBy',
    ],
    statuses: ['IN_REVIEW'],
    sortBy: 'decideBy',
    position: 1,
  }),
);
