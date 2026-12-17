import { defineObject } from 'twenty-sdk/define';

import { dateTimeField, selectField, textField } from 'src/constants/field-builders';
import { LABEL_FIELD_IDS, OBJECT_IDS } from 'src/constants/universal-identifiers';
import { BUYING_ROLES } from 'src/domain/crm-values';

// Who does what on one deal (spec R-2.2-4): who approves the COA, who signs the PO.
export default defineObject({
  universalIdentifier: OBJECT_IDS.buyingRole,
  nameSingular: 'buyingRole',
  namePlural: 'buyingRoles',
  labelSingular: 'Buying role',
  labelPlural: 'Buying roles',
  description: "A person's role on one deal; the same person can hold a different role on another deal",
  icon: 'IconUsersGroup',
  labelIdentifierFieldMetadataUniversalIdentifier: LABEL_FIELD_IDS.buyingRole,
  fields: [
    textField({ universalIdentifier: LABEL_FIELD_IDS.buyingRole, name: 'name', label: 'Who and role', icon: 'IconAbc' }),
    selectField({ universalIdentifier: '7f1ea4c3-d2c1-4750-8dc5-a953c383f7c2', name: 'roleOnDeal', label: 'Role', icon: 'IconUserStar', options: BUYING_ROLES }),
    textField({ universalIdentifier: 'd35584bc-5791-42bc-946b-247ebe0110d3', name: 'roleKey', label: 'Role key', icon: 'IconKey', description: '<deal id>:<person id>:<role>; unique so a role is recorded once', isUnique: true }),
    textField({ universalIdentifier: 'b42da4d1-e597-4946-aa71-94cb398ae35b', name: 'note', label: 'Note', icon: 'IconNotes' }),
    textField({ universalIdentifier: 'f7bc706a-2e8e-4464-9821-e43de2f01d9b', name: 'assignedBy', label: 'Assigned by', icon: 'IconUser' }),
    dateTimeField({ universalIdentifier: 'b791a420-6a3e-4e6a-8c4f-38eda99dfba8', name: 'assignedAt', label: 'Assigned at', icon: 'IconClock' }),
  ],
});
