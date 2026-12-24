import { definePageLayoutTab } from 'twenty-sdk/define';

import { buildNextStepTab } from 'src/vendors/schema/build-vendor-ui';

export default definePageLayoutTab(buildNextStepTab('vendorScorecard'));
