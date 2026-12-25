import {
  defineField,
  FieldType,
  RelationType,
} from 'twenty-sdk/define';

import { OBJECT_IDS, RELATION_IDS } from 'src/constants/universal-identifiers';

export default defineField({
  universalIdentifier: RELATION_IDS.productProductDocuments,
  objectUniversalIdentifier: OBJECT_IDS.product,
  type: FieldType.RELATION,
  name: 'documents',
  label: 'Documents',
  icon: 'IconFileCertificate',
  relationTargetObjectMetadataUniversalIdentifier: OBJECT_IDS.productDocument,
  relationTargetFieldMetadataUniversalIdentifier: RELATION_IDS.productDocumentProduct,
  universalSettings: {
    relationType: RelationType.ONE_TO_MANY,
  },
});
