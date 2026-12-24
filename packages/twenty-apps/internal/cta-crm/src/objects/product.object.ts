import { defineObject } from 'twenty-sdk/define';

import {
  booleanField,
  numericField,
  selectField,
  textField,
} from 'src/constants/field-builders';
import { LABEL_FIELD_IDS, OBJECT_IDS } from 'src/constants/universal-identifiers';
import { PRODUCT_FORMS } from 'src/domain/crm-values';
import { buildInverseFields } from 'src/vendors/schema/build-vendor-object';

export default defineObject({
  universalIdentifier: OBJECT_IDS.product,
  nameSingular: 'product',
  namePlural: 'products',
  labelSingular: 'Product',
  labelPlural: 'Products',
  description: 'A botanical product or extract CTA buys or sells',
  icon: 'IconLeaf',
  labelIdentifierFieldMetadataUniversalIdentifier: LABEL_FIELD_IDS.product,
  fields: [
    textField({ universalIdentifier: LABEL_FIELD_IDS.product, name: 'name', label: 'Name', icon: 'IconAbc', description: 'e.g. Ashwagandha extract 5% withanolides' }),
    textField({ universalIdentifier: '61e0f6e3-aa21-4448-a4e0-bad6ae972621', name: 'botanical', label: 'Botanical', icon: 'IconPlant', description: 'Common and/or Latin name' }),
    textField({ universalIdentifier: 'a3a70447-114c-4ab8-8068-5c3db9daf5bb', name: 'plantPart', label: 'Plant part', icon: 'IconPlant2' }),
    textField({ universalIdentifier: '1c4cb346-aed9-4761-8483-51bd7aeeda94', name: 'extractSpec', label: 'Extract spec', icon: 'IconFlask', description: 'Marker and strength, e.g. 5% withanolides' }),
    selectField({ universalIdentifier: '9ea275c8-b195-465c-8df7-b67c2dc6bebe', name: 'form', label: 'Form', icon: 'IconBox', options: PRODUCT_FORMS }),
    textField({ universalIdentifier: '1ca269b9-d5ed-4a67-9fc4-bff82593349b', name: 'hsnCode', label: 'HSN code', icon: 'IconHash' }),
    booleanField({ universalIdentifier: '65d9d7d5-ce60-4df6-b55f-15a53321e85e', name: 'stocked', label: 'Stocked', icon: 'IconBuildingWarehouse', defaultValue: false }),
    numericField({ universalIdentifier: 'd657072f-ee62-4768-b0cf-40ed60e9db9d', name: 'standardMoqKg', label: 'Standard MOQ (kg)', icon: 'IconScale' }),
    ...buildInverseFields('product'),
  ],
});
