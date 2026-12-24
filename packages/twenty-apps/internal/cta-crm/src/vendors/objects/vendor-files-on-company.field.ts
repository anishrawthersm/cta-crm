import { defineField, STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS } from 'twenty-sdk/define';

import { buildInverseFields } from 'src/vendors/schema/build-vendor-object';

const [vendorFiles] = buildInverseFields('company');

export default defineField({
  ...(vendorFiles as Omit<Parameters<typeof defineField>[0], 'objectUniversalIdentifier'>),
  objectUniversalIdentifier: STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.company.universalIdentifier,
} as Parameters<typeof defineField>[0]);
