import { defineView } from 'twenty-sdk/define';

import { buildVendorView } from 'src/vendors/schema/build-vendor-ui';

export default defineView(
  buildVendorView({
    name: 'Open issues',
    objectName: 'vendorIssue',
    fields: ['vendor', 'severity', 'category', 'ownerName', 'dueOn', 'status'],
    statuses: ['OPEN', 'CONTAINED', 'ACTION_PLANNED', 'ACTION_DONE'],
    sortBy: 'dueOn',
    position: 1,
  }),
);
