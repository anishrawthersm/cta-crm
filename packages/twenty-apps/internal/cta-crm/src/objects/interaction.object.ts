import { defineObject } from 'twenty-sdk/define';

import { dateTimeField, selectField, textField } from 'src/constants/field-builders';
import { LABEL_FIELD_IDS, OBJECT_IDS } from 'src/constants/universal-identifiers';
import { INTERACTION_CHANNELS, INTERACTION_DIRECTIONS } from 'src/domain/crm-values';

// CTA "Activity": calls, WhatsApp chats and meetings Twenty does not sync itself.
export default defineObject({
  universalIdentifier: OBJECT_IDS.interaction,
  nameSingular: 'interaction',
  namePlural: 'interactions',
  labelSingular: 'Activity',
  labelPlural: 'Activities',
  description: 'Logged email, call, WhatsApp or meeting with a party',
  icon: 'IconMessages',
  labelIdentifierFieldMetadataUniversalIdentifier: LABEL_FIELD_IDS.interaction,
  fields: [
    textField({ universalIdentifier: LABEL_FIELD_IDS.interaction, name: 'name', label: 'Summary', icon: 'IconAbc' }),
    selectField({ universalIdentifier: '9d45ebc3-fa10-41ff-ad1a-3e7fd3995cde', name: 'channel', label: 'Channel', icon: 'IconMessageCircle', options: INTERACTION_CHANNELS, defaultValue: 'CALL' }),
    selectField({ universalIdentifier: 'b60e6419-7a52-4ebf-a2dc-87e61b5c1595', name: 'direction', label: 'Direction', icon: 'IconArrowsExchange', options: INTERACTION_DIRECTIONS }),
    dateTimeField({ universalIdentifier: 'ddd7d669-31cd-45b1-8967-29782b46bd13', name: 'occurredAt', label: 'Occurred at', icon: 'IconCalendarEvent' }),
    textField({ universalIdentifier: '591a089f-789b-40a1-b900-f9618370456c', name: 'notes', label: 'Notes', icon: 'IconNotes' }),
  ],
});
