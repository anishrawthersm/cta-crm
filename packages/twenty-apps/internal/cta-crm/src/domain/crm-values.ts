import type { SelectOptionSpec } from 'src/constants/build-select-options';

// Value lists shared by object definitions and domain rules. Values are stored, labels are not.
export const PARTY_TYPES = [
  ['BUYER', 'Buyer', 'green'],
  ['SUPPLIER', 'Supplier', 'blue'],
  ['BOTH', 'Buyer and supplier', 'turquoise'],
  ['JOB_WORK_PARTNER', 'Job-work partner', 'purple'],
  ['PORTAL', 'Portal', 'gray'],
] as const satisfies readonly SelectOptionSpec[];

export const TIERS = [
  ['A', 'A', 'green'],
  ['B', 'B', 'yellow'],
  ['C', 'C', 'gray'],
] as const satisfies readonly SelectOptionSpec[];

export const PARTY_SOURCES = [
  ['INDIAMART', 'IndiaMART', 'orange'],
  ['EXPORTERSINDIA', 'ExportersIndia', 'yellow'],
  ['WEBSITE', 'Website', 'blue'],
  ['EMAIL', 'Email', 'sky'],
  ['REFERRAL', 'Referral', 'green'],
  ['IMPORT', 'Sheet import', 'gray'],
  ['OTHER', 'Other', 'gray'],
] as const satisfies readonly SelectOptionSpec[];

export const ENQUIRY_SOURCES = PARTY_SOURCES.filter(([value]) => value !== 'IMPORT');

export const EMAIL_VERIFICATION_STATUSES = [
  ['UNVERIFIED', 'Not verified', 'gray'],
  ['VALID', 'Valid', 'green'],
  ['RISKY', 'Risky', 'orange'],
  ['INVALID', 'Invalid', 'red'],
  ['UNKNOWN', 'Unknown', 'yellow'],
] as const satisfies readonly SelectOptionSpec[];

export const PRODUCT_FORMS = [
  ['POWDER', 'Powder', 'yellow'],
  ['EXTRACT_POWDER', 'Extract powder', 'orange'],
  ['LIQUID', 'Liquid', 'sky'],
  ['OIL', 'Oil', 'yellow'],
  ['RAW', 'Raw / whole', 'green'],
  ['CUT', 'Cut / TBC', 'turquoise'],
  ['GRANULES', 'Granules', 'purple'],
  ['OTHER', 'Other', 'gray'],
] as const satisfies readonly SelectOptionSpec[];

export const ENQUIRY_STATUSES = [
  ['NEW', 'New', 'sky'],
  ['QUALIFIED', 'Qualified', 'blue'],
  ['QUOTED', 'Quoted', 'purple'],
  ['CONVERTED', 'Converted', 'green'],
  ['DISQUALIFIED', 'Disqualified', 'gray'],
  ['DUPLICATE', 'Duplicate', 'gray'],
] as const satisfies readonly SelectOptionSpec[];

export const ENQUIRY_CLASSIFICATIONS = [
  ['ENQUIRY', 'Enquiry', 'green'],
  ['CM_ENQUIRY', 'Contract manufacturing enquiry', 'purple'],
  ['QTY_UNSTATED', 'Quantity unstated', 'yellow'],
  ['PORTAL_BROADCAST', 'Portal broadcast', 'gray'],
  ['NOISE', 'Noise', 'gray'],
  ['ESCALATE', 'Escalate to Anish', 'red'],
] as const satisfies readonly SelectOptionSpec[];

export const QUANTITY_UNITS = [
  ['KG', 'kg', 'gray'],
  ['G', 'g', 'gray'],
  ['MT', 'Metric tonne', 'gray'],
  ['QUINTAL', 'Quintal', 'gray'],
  ['LB', 'lb', 'gray'],
  ['UNSTATED', 'Not stated', 'yellow'],
] as const satisfies readonly SelectOptionSpec[];

export const QUOTATION_STATUSES = [
  ['DRAFT', 'Draft', 'gray'],
  ['PENDING_APPROVAL', 'Awaiting approval', 'yellow'],
  ['APPROVED', 'Approved', 'turquoise'],
  ['SENT', 'Sent', 'blue'],
  ['WON', 'Won', 'green'],
  ['LOST', 'Lost', 'red'],
  ['EXPIRED', 'Expired', 'orange'],
] as const satisfies readonly SelectOptionSpec[];

export const INCOTERMS = [
  ['EXW', 'EXW', 'gray'],
  ['FCA', 'FCA', 'gray'],
  ['FOB', 'FOB', 'blue'],
  ['CFR', 'CFR', 'sky'],
  ['CIF', 'CIF', 'sky'],
  ['CPT', 'CPT', 'turquoise'],
  ['CIP', 'CIP', 'turquoise'],
  ['DAP', 'DAP', 'purple'],
  ['DDP', 'DDP', 'purple'],
] as const satisfies readonly SelectOptionSpec[];

export const ORDER_REQUEST_STATUSES = [
  ['PENDING', 'Pending', 'yellow'],
  ['ACCEPTED', 'Accepted by ERP', 'green'],
  ['REJECTED', 'Rejected by ERP', 'red'],
  ['NEEDS_RECONCILIATION', 'Needs reconciliation', 'orange'],
] as const satisfies readonly SelectOptionSpec[];

export const MANUFACTURING_JOB_STATUSES = [
  ['ENQUIRY', 'Enquiry', 'sky'],
  ['SAMPLING', 'Sampling', 'yellow'],
  ['TRIAL_BATCH', 'Trial batch', 'orange'],
  ['IN_PRODUCTION', 'In production', 'blue'],
  ['COMPLETED', 'Completed', 'green'],
  ['CANCELLED', 'Cancelled', 'gray'],
] as const satisfies readonly SelectOptionSpec[];

export const INTERACTION_CHANNELS = [
  ['EMAIL', 'Email', 'sky'],
  ['CALL', 'Call', 'green'],
  ['WHATSAPP', 'WhatsApp', 'turquoise'],
  ['MEETING', 'Meeting', 'purple'],
  ['OTHER', 'Other', 'gray'],
] as const satisfies readonly SelectOptionSpec[];

export const INTERACTION_DIRECTIONS = [
  ['INBOUND', 'Inbound', 'blue'],
  ['OUTBOUND', 'Outbound', 'green'],
] as const satisfies readonly SelectOptionSpec[];

type ValueOf<TSpecs extends readonly SelectOptionSpec[]> = TSpecs[number][0];

export type EnquiryStatus = ValueOf<typeof ENQUIRY_STATUSES>;
export type QuotationStatus = ValueOf<typeof QUOTATION_STATUSES>;
export type QuantityUnit = ValueOf<typeof QUANTITY_UNITS>;
export type Incoterm = ValueOf<typeof INCOTERMS>;
