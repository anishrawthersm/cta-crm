import { defineView } from 'twenty-sdk/define';

import { buildVendorView } from 'src/vendors/schema/build-vendor-ui';

export default defineView(
  buildVendorView({
    name: 'Agreements by notice date',
    objectName: 'vendorAgreement',
    fields: [
      'vendor',
      'endsOn',
      'noticeDeadline',
      'renewalType',
      'renewalDecision',
      'drawnInr',
      'ceilingInr',
    ],
    statuses: ['EXECUTED'],
    sortBy: 'noticeDeadline',
    position: 1,
  }),
);
