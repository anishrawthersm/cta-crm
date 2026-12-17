import {
  defineField,
  FieldType,
  OnDeleteAction,
  RelationType,
} from 'twenty-sdk/define';

import { OBJECT_IDS, RELATION_IDS } from 'src/constants/universal-identifiers';

export default defineField({
  universalIdentifier: RELATION_IDS.documentLinkServiceCase,
  objectUniversalIdentifier: OBJECT_IDS.productDocumentLink,
  type: FieldType.RELATION,
  name: 'serviceCase',
  label: 'Case',
  icon: 'IconLifebuoy',
  relationTargetObjectMetadataUniversalIdentifier: OBJECT_IDS.serviceCase,
  relationTargetFieldMetadataUniversalIdentifier: RELATION_IDS.serviceCaseDocumentLinks,
  universalSettings: {
    relationType: RelationType.MANY_TO_ONE,
    onDelete: OnDeleteAction.SET_NULL,
    joinColumnName: 'serviceCaseId',
  },
});
