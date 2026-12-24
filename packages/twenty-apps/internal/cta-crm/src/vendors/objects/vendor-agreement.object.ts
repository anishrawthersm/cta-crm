import { defineObject } from 'twenty-sdk/define';

import { buildVendorObject } from 'src/vendors/schema/build-vendor-object';

export default defineObject(buildVendorObject('vendorAgreement'));
