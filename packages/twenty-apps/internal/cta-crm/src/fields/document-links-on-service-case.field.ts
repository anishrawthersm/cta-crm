import {
  defineField,
  FieldType,
  RelationType,
} from 'twenty-sdk/define';

import { OBJECT_IDS, RELATION_IDS } from 'src/constants/universal-identifiers';

export default defineField({
  universalIdentifier: RELATION_IDS.serviceCaseDocumentLinks,
  objectUniversalIdentifier: OBJECT_IDS.serviceCase,
  type: FieldType.RELATION,
  name: 'documentLinks',
  label: 'Documents used',
  icon: 'IconPaperclip',
  relationTargetObjectMetadataUniversalIdentifier: OBJECT_IDS.productDocumentLink,
  relationTargetFieldMetadataUniversalIdentifier: RELATION_IDS.documentLinkServiceCase,
  universalSettings: {
    relationType: RelationType.ONE_TO_MANY,
  },
});
