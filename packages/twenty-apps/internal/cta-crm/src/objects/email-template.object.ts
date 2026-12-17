import { defineObject } from 'twenty-sdk/define';

import { dateTimeField, numberField, selectField, textField } from 'src/constants/field-builders';
import { LABEL_FIELD_IDS, OBJECT_IDS } from 'src/constants/universal-identifiers';
import { EMAIL_TEMPLATE_STATUSES } from 'src/domain/crm-values';

// One record per version; a published version is frozen by its content hash.
export default defineObject({
  universalIdentifier: OBJECT_IDS.emailTemplate,
  nameSingular: 'emailTemplate',
  namePlural: 'emailTemplates',
  labelSingular: 'Email template',
  labelPlural: 'Email templates',
  description: 'Plain-text campaign email with merge fields; publish a version before a campaign can use it',
  icon: 'IconMailCode',
  labelIdentifierFieldMetadataUniversalIdentifier: LABEL_FIELD_IDS.emailTemplate,
  fields: [
    textField({ universalIdentifier: LABEL_FIELD_IDS.emailTemplate, name: 'name', label: 'Name', icon: 'IconAbc' }),
    textField({ universalIdentifier: 'addd70ed-9283-43b3-a875-7b79640dd16e', name: 'templateKey', label: 'Template key', icon: 'IconKey' }),
    numberField({ universalIdentifier: 'cb5abe44-15b3-4060-bd9f-340083786fb6', name: 'version', label: 'Version', icon: 'IconVersions', defaultValue: 1 }),
    textField({ universalIdentifier: '3a98e4fd-b9b3-4e3c-8c26-c73ecfdf00a3', name: 'versionKey', label: 'Version key', icon: 'IconTag', description: '<templateKey>@<version>', isUnique: true }),
    selectField({ universalIdentifier: '2ef662ea-3266-44fe-84b4-7d959fabb4e4', name: 'status', label: 'Status', icon: 'IconProgress', options: EMAIL_TEMPLATE_STATUSES, defaultValue: 'DRAFT' }),
    textField({ universalIdentifier: 'bb77f70a-7f7f-44c6-adb7-f182d663dd6e', name: 'subject', label: 'Subject', icon: 'IconMail', description: 'Merge fields: {{firstName}} {{lastName}} {{companyName}} {{country}}' }),
    textField({ universalIdentifier: 'e25e54b0-6d75-4a2c-b07e-08d2a14dcd36', name: 'body', label: 'Body', icon: 'IconAlignLeft', description: 'Plain text; the unsubscribe line is added when it sends' }),
    textField({ universalIdentifier: '4b48316b-fb27-4585-830b-4fdc5ca726ef', name: 'contentHash', label: 'Published content hash', icon: 'IconFingerprint' }),
    dateTimeField({ universalIdentifier: '4cfb7b45-ce51-4524-8ef0-df35eb3e5f45', name: 'publishedAt', label: 'Published at', icon: 'IconClock' }),
    textField({ universalIdentifier: 'de262a05-0142-4c4d-b911-123b098fdfca', name: 'publishedBy', label: 'Published by', icon: 'IconUser' }),
  ],
});
