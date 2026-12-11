// Header aliases per CTA source sheet. The real sheet headers were not available when this
// was written (see docs/cta/BUILD_STATUS.md); add their exact spellings here when they are.
export type ImportColumn =
  | 'company'
  | 'contactName'
  | 'email'
  | 'phone'
  | 'city'
  | 'state'
  | 'country'
  | 'gstin'
  | 'product'
  | 'botanical'
  | 'plantPart'
  | 'spec'
  | 'form'
  | 'hsnCode'
  | 'price'
  | 'currency'
  | 'quantity'
  | 'unit'
  | 'quotedOn';

export type ImportPresetName =
  | 'supplier-contacts'
  | 'extract-price'
  | 'raw-botanicals-price'
  | 'purchase-price';

export type ImportPreset = {
  name: ImportPresetName;
  description: string;
  requiredColumns: readonly ImportColumn[];
  columns: Partial<Record<ImportColumn, readonly string[]>>;
};

const SUPPLIER = ['supplier', 'supplier name', 'vendor', 'manufacturer', 'company', 'company name', 'firm', 'party'];
const PRICE = ['price', 'rate', 'price/kg', 'price per kg', 'rate per kg', 'rate/kg', 'inr/kg', 'price (inr/kg)', 'price inr', 'cost'];
const QUANTITY = ['qty', 'quantity', 'moq', 'qty (kg)', 'quantity (kg)'];
const UNIT = ['unit', 'uom', 'units'];
const LOCATION = ['location', 'city', 'place', 'origin'];
const DATE = ['date', 'quote date', 'quoted on', 'updated', 'updated on', 'last updated'];

export const IMPORT_PRESETS: Record<ImportPresetName, ImportPreset> = {
  'supplier-contacts': {
    name: 'supplier-contacts',
    description: 'Supplier contacts file: companies (suppliers) and their people',
    requiredColumns: ['company'],
    columns: {
      company: SUPPLIER,
      contactName: ['contact', 'contact person', 'contact name', 'name', 'person'],
      email: ['email', 'e-mail', 'email id', 'mail'],
      phone: ['phone', 'mobile', 'contact no', 'contact number', 'whatsapp', 'phone no'],
      city: LOCATION,
      state: ['state', 'region'],
      country: ['country'],
      gstin: ['gst', 'gstin', 'gst no', 'gst number'],
    },
  },
  'extract-price': {
    name: 'extract-price',
    description: 'CTA Extract Price database v2: extract products and supplier prices',
    requiredColumns: ['product', 'company', 'price'],
    columns: {
      product: ['product', 'product name', 'extract', 'item', 'material'],
      spec: ['spec', 'specification', 'standardisation', 'standardization', 'marker', 'assay'],
      company: SUPPLIER,
      price: PRICE,
      currency: ['currency'],
      quantity: QUANTITY,
      unit: UNIT,
      city: LOCATION,
      hsnCode: ['hsn', 'hsn code'],
      quotedOn: DATE,
    },
  },
  'raw-botanicals-price': {
    name: 'raw-botanicals-price',
    description: 'CTA Raw Botanicals Price Database: raw herbs and supplier prices',
    requiredColumns: ['product', 'company', 'price'],
    columns: {
      product: ['product', 'herb', 'botanical', 'item', 'common name', 'raw material'],
      botanical: ['botanical name', 'latin name', 'scientific name'],
      plantPart: ['part', 'plant part', 'part used'],
      form: ['form', 'type', 'cut'],
      company: SUPPLIER,
      price: PRICE,
      currency: ['currency'],
      quantity: QUANTITY,
      unit: UNIT,
      city: LOCATION,
      quotedOn: DATE,
    },
  },
  'purchase-price': {
    name: 'purchase-price',
    description: 'Purchase Price Database: what CTA paid suppliers',
    requiredColumns: ['product', 'company', 'price'],
    columns: {
      product: ['product', 'item', 'material', 'product name'],
      spec: ['spec', 'specification', 'grade'],
      company: SUPPLIER,
      price: PRICE,
      currency: ['currency'],
      quantity: QUANTITY,
      unit: UNIT,
      city: LOCATION,
      quotedOn: ['date', 'purchase date', 'invoice date', 'po date'],
    },
  },
};
