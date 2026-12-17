import {
  defineField,
  FieldType,
  RelationType,
} from 'twenty-sdk/define';

import { OBJECT_IDS, RELATION_IDS } from 'src/constants/universal-identifiers';

export default defineField({
  universalIdentifier: RELATION_IDS.quotationDocumentLinks,
  objectUniversalIdentifier: OBJECT_IDS.quotation,
  type: FieldType.RELATION,
  name: 'documentLinks',
  label: 'Documents used',
  icon: 'IconPaperclip',
  relationTargetObjectMetadataUniversalIdentifier: OBJECT_IDS.productDocumentLink,
  relationTargetFieldMetadataUniversalIdentifier: RELATION_IDS.documentLinkQuotation,
  universalSettings: {
    relationType: RelationType.ONE_TO_MANY,
  },
});
