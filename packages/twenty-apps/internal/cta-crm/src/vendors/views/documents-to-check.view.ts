import { defineView } from 'twenty-sdk/define';

import { buildVendorView } from 'src/vendors/schema/build-vendor-ui';

export default defineView(
  buildVendorView({
    name: 'Documents to check',
    objectName: 'vendorEvidence',
    fields: [
      'vendor',
      'evidenceType',
      'issuer',
      'referenceNumber',
      'validUntil',
      'file',
    ],
    statuses: ['SUBMITTED'],
    position: 1,
  }),
);
