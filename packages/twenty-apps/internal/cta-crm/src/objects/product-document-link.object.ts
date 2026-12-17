import { defineObject } from 'twenty-sdk/define';

import { dateTimeField, textField } from 'src/constants/field-builders';
import { LABEL_FIELD_IDS, OBJECT_IDS } from 'src/constants/universal-identifiers';

// Which document version was used on a quotation or a service case. Linking sends nothing.
export default defineObject({
  universalIdentifier: OBJECT_IDS.productDocumentLink,
  nameSingular: 'productDocumentLink',
  namePlural: 'productDocumentLinks',
  labelSingular: 'Document used',
  labelPlural: 'Documents used',
  description: 'An approved product document linked to a quotation or a service case',
  icon: 'IconPaperclip',
  labelIdentifierFieldMetadataUniversalIdentifier: LABEL_FIELD_IDS.productDocumentLink,
  fields: [
    textField({ universalIdentifier: LABEL_FIELD_IDS.productDocumentLink, name: 'name', label: 'Document and record', icon: 'IconAbc' }),
    textField({ universalIdentifier: '54d886f7-277d-424f-9703-ea8286d5fe04', name: 'linkKey', label: 'Link key', icon: 'IconKey', description: '<version key>:<quotation|serviceCase>:<record id>; unique so a document is linked once', isUnique: true }),
    textField({ universalIdentifier: '041d3407-13d2-4b60-9f0f-63f145da6325', name: 'documentVersionKey', label: 'Document version', icon: 'IconTag' }),
    textField({ universalIdentifier: 'f5212f60-cd7e-43d3-a7cb-69c010fd470a', name: 'linkedBy', label: 'Linked by', icon: 'IconUser' }),
    dateTimeField({ universalIdentifier: 'ef6a3215-fa9d-4c77-b1e7-1139fef3c1c9', name: 'linkedAt', label: 'Linked at', icon: 'IconClock' }),
  ],
});
