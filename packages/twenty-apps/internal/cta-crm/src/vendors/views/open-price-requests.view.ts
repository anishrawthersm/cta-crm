import { defineView } from 'twenty-sdk/define';

import { buildVendorView } from 'src/vendors/schema/build-vendor-ui';

export default defineView(
  buildVendorView({
    name: 'Open price requests',
    objectName: 'priceRequest',
    fields: [
      'product',
      'quantityKg',
      'deliverySite',
      'status',
      'closesAt',
      'neededBy',
    ],
    statuses: ['DRAFT', 'OPEN', 'CLOSED'],
    sortBy: 'closesAt',
    position: 1,
  }),
);
