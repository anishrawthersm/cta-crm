import { defineView } from 'twenty-sdk/define';

import { buildVendorView } from 'src/vendors/schema/build-vendor-ui';

export default defineView(
  buildVendorView({
    name: 'Verified documents by expiry',
    objectName: 'vendorEvidence',
    fields: ['vendor', 'evidenceType', 'coversSite', 'validUntil', 'file'],
    statuses: ['VERIFIED'],
    sortBy: 'validUntil',
    position: 1,
  }),
);
