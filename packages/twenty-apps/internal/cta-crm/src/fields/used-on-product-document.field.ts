import {
  defineField,
  FieldType,
  RelationType,
} from 'twenty-sdk/define';

import { OBJECT_IDS, RELATION_IDS } from 'src/constants/universal-identifiers';

export default defineField({
  universalIdentifier: RELATION_IDS.productDocumentLinks,
  objectUniversalIdentifier: OBJECT_IDS.productDocument,
  type: FieldType.RELATION,
  name: 'usedOn',
  label: 'Used on',
  icon: 'IconPaperclip',
  relationTargetObjectMetadataUniversalIdentifier: OBJECT_IDS.productDocumentLink,
  relationTargetFieldMetadataUniversalIdentifier: RELATION_IDS.documentLinkDocument,
  universalSettings: {
    relationType: RelationType.ONE_TO_MANY,
  },
});
