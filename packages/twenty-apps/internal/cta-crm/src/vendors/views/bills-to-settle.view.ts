import { defineView } from 'twenty-sdk/define';

import { buildVendorView } from 'src/vendors/schema/build-vendor-ui';

export default defineView(
  buildVendorView({
    name: 'Bills to settle',
    objectName: 'vendorBill',
    fields: [
      'vendor',
      'invoiceNumber',
      'amount',
      'payableAmount',
      'heldAmount',
      'payBy',
      'status',
    ],
    statuses: ['MATCHED', 'HELD', 'APPROVED', 'DISPUTED'],
    sortBy: 'payBy',
    position: 1,
  }),
);
