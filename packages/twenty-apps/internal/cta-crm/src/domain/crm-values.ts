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

export const ENQUIRY_SOURCES = [
  ...PARTY_SOURCES.filter(([value]) => value !== 'IMPORT'),
  ['API', 'Partner API', 'purple'],
] as const satisfies readonly SelectOptionSpec[];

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

export const CASE_STATUSES = [
  ['NEW', 'New', 'sky'],
  ['OPEN', 'Open', 'blue'],
  ['WAITING_ON_CUSTOMER', 'Waiting on customer', 'yellow'],
  ['RESOLVED', 'Resolved', 'green'],
  ['CLOSED', 'Closed', 'gray'],
] as const satisfies readonly SelectOptionSpec[];

export const CASE_PRIORITIES = [
  ['URGENT', 'Urgent', 'red'],
  ['HIGH', 'High', 'orange'],
  ['NORMAL', 'Normal', 'blue'],
  ['LOW', 'Low', 'gray'],
] as const satisfies readonly SelectOptionSpec[];

export const CASE_CATEGORIES = [
  ['QUOTE_REQUEST', 'Quote request', 'blue'],
  ['ORDER_ISSUE', 'Order or shipment issue', 'orange'],
  ['QUALITY_COMPLAINT', 'Quality complaint', 'red'],
  ['DOCUMENTATION', 'Documents (COA / MSDS / invoice)', 'purple'],
  ['PAYMENT', 'Payment', 'green'],
  ['OTHER', 'Other', 'gray'],
] as const satisfies readonly SelectOptionSpec[];

// INTAKE holds mail from unknown senders until someone links or creates the contact (spec §2.4).
export const CASE_QUEUES = [
  ['INTAKE', 'Intake (unknown sender)', 'gray'],
  ['SALES', 'Sales', 'blue'],
  ['SERVICE', 'Service', 'orange'],
  ['ACCOUNTS', 'Accounts', 'green'],
] as const satisfies readonly SelectOptionSpec[];

export const CASE_CHANNELS = [
  ['EMAIL', 'Email', 'sky'],
  ['WHATSAPP', 'WhatsApp', 'green'],
  ['SMS', 'SMS', 'blue'],
  ['PHONE', 'Phone', 'purple'],
  ['TELEGRAM', 'Telegram', 'turquoise'],
  ['WECHAT', 'WeChat', 'green'],
  ['OTHER', 'Other', 'gray'],
] as const satisfies readonly SelectOptionSpec[];

export const SLA_BREACHES = [
  ['NONE', 'On track', 'green'],
  ['FIRST_RESPONSE', 'First response late', 'orange'],
  ['RESOLUTION', 'Resolution late', 'red'],
  ['BOTH', 'Both late', 'red'],
] as const satisfies readonly SelectOptionSpec[];

export const CASE_RESOLUTION_CODES = [
  ['ANSWERED', 'Answered', 'green'],
  ['REPLACED', 'Replaced or re-shipped', 'blue'],
  ['CREDIT_NOTE', 'Credit note issued', 'purple'],
  ['NO_FAULT_FOUND', 'No fault found', 'gray'],
  ['DUPLICATE', 'Duplicate', 'gray'],
  ['NO_RESPONSE', 'Customer did not respond', 'yellow'],
] as const satisfies readonly SelectOptionSpec[];

export const SEQUENCE_STATUSES = [
  ['DRAFT', 'Draft', 'gray'],
  ['PUBLISHED', 'Published', 'green'],
  ['ARCHIVED', 'Archived', 'gray'],
] as const satisfies readonly SelectOptionSpec[];

export const ENROLLMENT_STATUSES = [
  ['ACTIVE', 'Active', 'blue'],
  ['COMPLETED', 'Completed', 'green'],
  ['STOPPED', 'Stopped', 'gray'],
] as const satisfies readonly SelectOptionSpec[];

export const COMMAND_STATUSES = [
  ['ANSWERED', 'Answered', 'sky'],
  ['NEEDS_INFO', 'Waiting for an answer', 'yellow'],
  ['PROPOSED', 'Waiting for yes', 'orange'],
  ['DONE', 'Done', 'green'],
  ['REFUSED', 'Refused', 'red'],
  ['CANCELLED', 'Cancelled', 'gray'],
  ['FAILED', 'Failed', 'red'],
  ['UNDONE', 'Undone', 'gray'],
] as const satisfies readonly SelectOptionSpec[];

// Twenty stores select values in UPPER_SNAKE_CASE; the command layer keeps lower-case risks
// and the log writer maps them (see toStoredRisk in run-command.ts).
export const COMMAND_RISKS = [
  ['READ', 'Read', 'sky'],
  ['WRITE', 'Change', 'orange'],
  ['EXTERNAL', 'Leaves the office', 'red'],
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

// Who a person is on one deal; the same person can hold a different role on another deal.
export const BUYING_ROLES = [
  ['DECISION_MAKER', 'Decision maker', 'purple'],
  ['TECHNICAL_QA', 'Technical or QA (approves the COA)', 'turquoise'],
  ['PROCUREMENT', 'Procurement (signs the PO)', 'blue'],
  ['FINANCE', 'Finance', 'green'],
  ['USER', 'User', 'sky'],
  ['INFLUENCER', 'Influencer', 'orange'],
  ['OTHER', 'Other', 'gray'],
] as const satisfies readonly SelectOptionSpec[];

export const HEALTH_BANDS = [
  ['HEALTHY', 'Healthy', 'green'],
  ['WATCH', 'Watch', 'yellow'],
  ['AT_RISK', 'At risk', 'red'],
] as const satisfies readonly SelectOptionSpec[];

export const COMPANY_TAGS = [
  ['KEY_ACCOUNT', 'Key account', 'purple'],
  ['NUTRACEUTICAL', 'Nutraceutical', 'green'],
  ['PHARMA', 'Pharma', 'blue'],
  ['FOOD_AND_BEVERAGE', 'Food and beverage', 'orange'],
  ['COSMETICS', 'Cosmetics', 'pink'],
  ['AYURVEDA', 'Ayurveda', 'turquoise'],
  ['DISTRIBUTOR', 'Distributor or trader', 'gray'],
  ['EXPORT', 'Export buyer', 'sky'],
  ['DOMESTIC', 'Domestic buyer', 'yellow'],
  ['SAMPLES_ONLY', 'Samples only so far', 'red'],
] as const satisfies readonly SelectOptionSpec[];

type ValueOf<TSpecs extends readonly SelectOptionSpec[]> = TSpecs[number][0];

export type EnquiryStatus = ValueOf<typeof ENQUIRY_STATUSES>;
export type QuotationStatus = ValueOf<typeof QUOTATION_STATUSES>;
export type QuantityUnit = ValueOf<typeof QUANTITY_UNITS>;
export type Incoterm = ValueOf<typeof INCOTERMS>;
export type BuyingRole = ValueOf<typeof BUYING_ROLES>;
export type HealthBand = ValueOf<typeof HEALTH_BANDS>;

// Where a person's email address came from; a guessed address is never emailed (INSTRUCTIONS §5).
export const EMAIL_ORIGINS = [
  ['GIVEN_BY_CONTACT', 'Given by the contact', 'green'],
  ['FROM_ENQUIRY', 'From an enquiry', 'blue'],
  ['IMPORTED', 'Imported list', 'gray'],
  ['GUESSED', 'Guessed - never emailed', 'red'],
] as const satisfies readonly SelectOptionSpec[];

export const CONTACT_LIST_KINDS = [
  ['STATIC', 'Fixed list of people', 'blue'],
  ['SEGMENT', 'Saved segment (rule)', 'purple'],
] as const satisfies readonly SelectOptionSpec[];

export const EMAIL_TEMPLATE_STATUSES = [
  ['DRAFT', 'Draft', 'gray'],
  ['PUBLISHED', 'Published', 'green'],
] as const satisfies readonly SelectOptionSpec[];

export const EMAIL_CAMPAIGN_STATUSES = [
  ['DRAFT', 'Draft', 'gray'],
  ['APPROVED', 'Approved', 'green'],
  ['QUEUED', 'Queued for sending', 'blue'],
  ['CANCELLED', 'Cancelled', 'red'],
] as const satisfies readonly SelectOptionSpec[];

// Spec R-2.4-4 in CTA's form: the documents buyers of extracts ask for.
export const PRODUCT_DOCUMENT_TYPES = [
  ['COA', 'Certificate of analysis (per lot)', 'green'],
  ['MSDS', 'Safety data sheet (MSDS)', 'red'],
  ['SPEC_SHEET', 'Specification sheet', 'blue'],
  ['CERTIFICATE', 'Certificate', 'purple'],
  ['TDS', 'Technical data sheet', 'sky'],
  ['OTHER', 'Other', 'gray'],
] as const satisfies readonly SelectOptionSpec[];

export const CERTIFICATE_SCHEMES = [
  ['ORGANIC', 'Organic', 'green'],
  ['HALAL', 'Halal', 'turquoise'],
  ['KOSHER', 'Kosher', 'blue'],
  ['GMP', 'GMP', 'purple'],
  ['FSSAI', 'FSSAI', 'orange'],
  ['ISO', 'ISO', 'sky'],
  ['OTHER', 'Other', 'gray'],
] as const satisfies readonly SelectOptionSpec[];

export const PRODUCT_DOCUMENT_STATUSES = [
  ['DRAFT', 'Draft', 'gray'],
  ['IN_REVIEW', 'In review', 'yellow'],
  ['APPROVED', 'Approved', 'green'],
  ['SUPERSEDED', 'Superseded', 'sky'],
  ['EXPIRED', 'Expired', 'red'],
] as const satisfies readonly SelectOptionSpec[];

export const DOCUMENT_AUDIENCES = [
  ['INTERNAL', 'Internal only', 'gray'],
  ['CUSTOMER_ON_REQUEST', 'Customer on request', 'blue'],
  ['PUBLIC', 'Public', 'green'],
] as const satisfies readonly SelectOptionSpec[];

export type ProductDocumentType = ValueOf<typeof PRODUCT_DOCUMENT_TYPES>;
export type ProductDocumentStatus = ValueOf<typeof PRODUCT_DOCUMENT_STATUSES>;
