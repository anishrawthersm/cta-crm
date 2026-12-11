import { defineCommandMenuItem } from 'twenty-sdk/define';

import { COMMAND_UI_IDS } from 'src/constants/universal-identifiers';

export default defineCommandMenuItem({
  universalIdentifier: COMMAND_UI_IDS.healthCommandMenuItem,
  label: 'CRM health and demo',
  shortLabel: 'CRM health',
  isPinned: true,
  availabilityType: 'GLOBAL',
  frontComponentUniversalIdentifier: COMMAND_UI_IDS.healthFrontComponent,
});
