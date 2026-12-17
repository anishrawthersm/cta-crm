import {
  defineField,
  FieldType,
  OnDeleteAction,
  RelationType,
} from 'twenty-sdk/define';

import { OBJECT_IDS, RELATION_IDS } from 'src/constants/universal-identifiers';

export default defineField({
  universalIdentifier: RELATION_IDS.documentLinkDocument,
  objectUniversalIdentifier: OBJECT_IDS.productDocumentLink,
  type: FieldType.RELATION,
  name: 'document',
  label: 'Document',
  icon: 'IconFileCertificate',
  relationTargetObjectMetadataUniversalIdentifier: OBJECT_IDS.productDocument,
  relationTargetFieldMetadataUniversalIdentifier: RELATION_IDS.productDocumentLinks,
  universalSettings: {
    relationType: RelationType.MANY_TO_ONE,
    onDelete: OnDeleteAction.SET_NULL,
    joinColumnName: 'documentId',
  },
});
