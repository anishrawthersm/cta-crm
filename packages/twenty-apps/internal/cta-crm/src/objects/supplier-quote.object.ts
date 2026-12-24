import { defineObject } from 'twenty-sdk/define';

import {
  currencyField,
  dateField,
  numericField,
  textField,
} from 'src/constants/field-builders';
import { LABEL_FIELD_IDS, OBJECT_IDS } from 'src/constants/universal-identifiers';
import { buildInverseFields, buildManyToOne, buildVendorField } from 'src/vendors/schema/build-vendor-object';
import { SUPPLIER_QUOTE_FIELDS, SUPPLIER_QUOTE_RELATIONS } from 'src/vendors/schema/vendor-schema';

// Replaces the Extract and Raw Botanicals price sheets over time.
export default defineObject({
  universalIdentifier: OBJECT_IDS.supplierQuote,
  nameSingular: 'supplierQuote',
  namePlural: 'supplierQuotes',
  labelSingular: 'Supplier quote',
  labelPlural: 'Supplier quotes',
  description: 'Price a supplier quoted CTA for a product',
  icon: 'IconReceipt',
  labelIdentifierFieldMetadataUniversalIdentifier: LABEL_FIELD_IDS.supplierQuote,
  fields: [
    textField({ universalIdentifier: LABEL_FIELD_IDS.supplierQuote, name: 'name', label: 'Reference', icon: 'IconAbc' }),
    currencyField({ universalIdentifier: '2cb712b9-3d40-473d-8bb9-c7cebf3d3ede', name: 'pricePerKg', label: 'Price per kg', icon: 'IconCurrencyRupee' }),
    numericField({ universalIdentifier: '71ae3737-1b68-41f1-ac4a-9b55c5dcc3ba', name: 'quantityKg', label: 'Quantity (kg)', icon: 'IconScale' }),
    textField({ universalIdentifier: '5c23e32b-6392-4a57-8379-c30fa4b525be', name: 'location', label: 'Location', icon: 'IconMapPin' }),
    dateField({ universalIdentifier: '74147832-de1e-45e0-9868-84e45ee09c42', name: 'quotedOn', label: 'Quoted on', icon: 'IconCalendar' }),
    textField({ universalIdentifier: '44396c33-2a47-4336-95f4-8df457aa7ca0', name: 'sourceReference', label: 'Source reference', icon: 'IconFileSpreadsheet', description: 'Original sheet row or agent reference; unique so a quote is recorded once', isUnique: true }),
    ...SUPPLIER_QUOTE_FIELDS.map((spec) => buildVendorField('supplierQuote', spec)),
    ...SUPPLIER_QUOTE_RELATIONS.map((relation) => buildManyToOne('supplierQuote', relation)),
    ...buildInverseFields('supplierQuote'),
  ],
});
