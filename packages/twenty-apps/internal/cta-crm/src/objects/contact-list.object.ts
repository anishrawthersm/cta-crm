import { defineObject } from 'twenty-sdk/define';

import { rawJsonField, selectField, textField } from 'src/constants/field-builders';
import { LABEL_FIELD_IDS, OBJECT_IDS } from 'src/constants/universal-identifiers';
import { CONTACT_LIST_KINDS } from 'src/domain/crm-values';

// Spec §2.3 lists and saved segments. A segment is evaluated when a campaign sends, not when saved.
export default defineObject({
  universalIdentifier: OBJECT_IDS.contactList,
  nameSingular: 'contactList',
  namePlural: 'contactLists',
  labelSingular: 'Contact list',
  labelPlural: 'Contact lists',
  description: 'A fixed list of people, or a saved segment over country, tier, party type, tags and product interest',
  icon: 'IconListDetails',
  labelIdentifierFieldMetadataUniversalIdentifier: LABEL_FIELD_IDS.contactList,
  fields: [
    textField({ universalIdentifier: LABEL_FIELD_IDS.contactList, name: 'name', label: 'Name', icon: 'IconAbc' }),
    textField({ universalIdentifier: '756a48fd-3a26-4a9c-b234-9b65f379f19c', name: 'listKey', label: 'List key', icon: 'IconKey', description: 'Short unique key, e.g. price-list-eu; unsubscribes apply to this list', isUnique: true }),
    selectField({ universalIdentifier: '4c4bb9e7-195f-4946-840f-3110cc2fbf09', name: 'kind', label: 'Kind', icon: 'IconCategory', options: CONTACT_LIST_KINDS, defaultValue: 'STATIC' }),
    rawJsonField({ universalIdentifier: '9a949cbe-1367-47c0-8799-0ff7e46707df', name: 'memberPersonIds', label: 'Members', icon: 'IconUsers', description: 'Fixed list: person IDs; add or remove through POST /s/campaigns/manage' }),
    rawJsonField({ universalIdentifier: 'f94f8a74-ec0e-47dc-aaee-d44973670832', name: 'segmentRule', label: 'Segment rule', icon: 'IconFilter', description: 'Segment: {"countries": [...], "tiers": [...], "partyTypes": [...], "tagsAny": [...], "productIds": [...]}' }),
  ],
});
