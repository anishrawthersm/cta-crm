import { defineView } from 'twenty-sdk/define';

import { buildVendorView } from 'src/vendors/schema/build-vendor-ui';

export default defineView(
  buildVendorView({
    name: 'Open orders',
    objectName: 'purchaseOrder',
    fields: [
      'vendor',
      'product',
      'quantityKg',
      'receivedKg',
      'acceptedKg',
      'deliverBy',
      'status',
    ],
    statuses: ['DRAFT', 'APPROVED', 'ISSUED', 'ACKNOWLEDGED', 'PART_RECEIVED'],
    sortBy: 'deliverBy',
    position: 1,
  }),
);
