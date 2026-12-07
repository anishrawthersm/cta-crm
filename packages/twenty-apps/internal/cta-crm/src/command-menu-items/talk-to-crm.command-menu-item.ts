import { defineCommandMenuItem } from 'twenty-sdk/define';

import { COMMAND_UI_IDS } from 'src/constants/universal-identifiers';

// Ctrl+K → "Talk to CRM" opens the command panel from anywhere.
export default defineCommandMenuItem({
  universalIdentifier: COMMAND_UI_IDS.talkToCrmCommandMenuItem,
  label: 'Talk to CRM',
  shortLabel: 'Talk to CRM',
  isPinned: true,
  availabilityType: 'GLOBAL',
  frontComponentUniversalIdentifier: COMMAND_UI_IDS.talkToCrmFrontComponent,
});
