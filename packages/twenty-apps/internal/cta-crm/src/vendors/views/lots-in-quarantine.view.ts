import { defineView } from 'twenty-sdk/define';

import { buildVendorView } from 'src/vendors/schema/build-vendor-ui';

export default defineView(
  buildVendorView({
    name: 'Lots in quarantine',
    objectName: 'materialLot',
    fields: [
      'vendor',
      'product',
      'supplierLot',
      'receivedKg',
      'testVerdict',
      'receivedOn',
    ],
    statuses: ['QUARANTINE'],
    sortBy: 'receivedOn',
    position: 1,
  }),
);
