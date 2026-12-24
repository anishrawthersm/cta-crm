import type { SelectOptionSpec } from 'src/constants/build-select-options';

// Stored values never change once released; labels may.
export const VENDOR_TYPES = [
  ['GROWER', 'Grower', 'green'],
  ['PLANTER', 'Planter', 'green'],
  ['FARMER_PRODUCER_ORGANISATION', 'Farmer producer organisation', 'green'],
  ['COOPERATIVE', 'Cooperative', 'green'],
  ['RAW_TRADER', 'Raw material trader', 'yellow'],
  ['MARKET_AGENT', 'Mandi or market agent', 'yellow'],
  ['AGGREGATOR', 'Aggregator', 'yellow'],
  ['IMPORTER', 'Importer', 'orange'],
  ['EXTRACT_MANUFACTURER', 'Extract manufacturer', 'blue'],
  ['OLEORESIN_MANUFACTURER', 'Oleoresin manufacturer', 'blue'],
  ['DISTILLER', 'Distiller', 'blue'],
  ['ISOLATE_MANUFACTURER', 'Isolate manufacturer', 'blue'],
  ['SPICE_PROCESSOR', 'Spice processor', 'blue'],
  ['DISTRIBUTOR', 'Distributor of finished material', 'orange'],
  ['PACKAGING_SUPPLIER', 'Packaging supplier', 'gray'],
  ['LABORATORY', 'Laboratory', 'purple'],
  ['SERVICE_PROVIDER', 'Service provider', 'purple'],
] as const satisfies readonly SelectOptionSpec[];

export const SUPPLY_CATEGORIES = [
  ['RAW_BOTANICAL', 'Raw botanical or spice', 'green'],
  ['FINISHED_EXTRACT', 'Finished extract', 'blue'],
  ['OLEORESIN_OR_OIL', 'Oleoresin or oil', 'orange'],
  ['ISOLATE', 'Isolate or speciality', 'purple'],
  ['VALUE_ADDED_SPICE', 'Value-added spice', 'yellow'],
  ['PACKAGING', 'Packaging', 'gray'],
  ['SERVICE', 'Service', 'gray'],
] as const satisfies readonly SelectOptionSpec[];

export const IDENTITY_STATUSES = [
  ['UNVERIFIED', 'Not checked', 'gray'],
  ['VERIFIED', 'Checked', 'green'],
  ['MISMATCH', 'Does not match', 'red'],
] as const satisfies readonly SelectOptionSpec[];

export const ENTERPRISE_CLASSES = [
  ['MICRO', 'Micro', 'green'],
  ['SMALL', 'Small', 'turquoise'],
  ['MEDIUM', 'Medium', 'blue'],
  ['NOT_REGISTERED', 'Not registered', 'gray'],
] as const satisfies readonly SelectOptionSpec[];

export const ENTERPRISE_ACTIVITIES = [
  ['MANUFACTURING', 'Manufacturing', 'blue'],
  ['SERVICES', 'Services', 'purple'],
  ['TRADING', 'Trading', 'yellow'],
] as const satisfies readonly SelectOptionSpec[];

export const PAYEE_STATUSES = [
  ['NOT_SET', 'Not set', 'gray'],
  ['VERIFIED', 'Verified', 'green'],
  ['ON_HOLD', 'Change being checked', 'red'],
] as const satisfies readonly SelectOptionSpec[];

export const SCORE_BANDS = [
  ['GOOD', 'Good', 'green'],
  ['WATCH', 'Watch', 'yellow'],
  ['STOP', 'Stop new orders', 'red'],
  ['NOT_ENOUGH_DATA', 'Not enough data', 'gray'],
] as const satisfies readonly SelectOptionSpec[];

export const APPROVAL_STATUSES = [
  ['DRAFT', 'Draft', 'gray'],
  ['IN_REVIEW', 'In review', 'yellow'],
  ['ACTIVE', 'Approved', 'green'],
  ['SUSPENDED', 'Suspended', 'orange'],
  ['CLOSED', 'Closed', 'red'],
] as const satisfies readonly SelectOptionSpec[];

export const RISK_LEVELS = [
  ['UNKNOWN', 'Not known', 'gray'],
  ['NONE', 'None', 'green'],
  ['LOW', 'Low', 'green'],
  ['MEDIUM', 'Medium', 'yellow'],
  ['HIGH', 'High', 'orange'],
  ['SEVERE', 'Severe', 'red'],
] as const satisfies readonly SelectOptionSpec[];

export const RISK_TIERS = [
  ['LOW', 'Low', 'green'],
  ['MEDIUM', 'Medium', 'yellow'],
  ['HIGH', 'High', 'red'],
  ['UNRATED', 'Not rated', 'gray'],
] as const satisfies readonly SelectOptionSpec[];

export const EVIDENCE_TYPES = [
  ['TAX_REGISTRATION', 'GST or tax registration', 'gray'],
  ['ENTERPRISE_REGISTRATION', 'Udyam registration', 'gray'],
  ['FOOD_LICENCE', 'FSSAI licence', 'orange'],
  ['GMP_CERTIFICATE', 'GMP certificate', 'blue'],
  ['FOOD_SAFETY_CERTIFICATE', 'Food safety certificate (FSSC or ISO 22000 or HACCP)', 'blue'],
  ['ORGANIC_CERTIFICATE', 'Organic certificate', 'green'],
  ['HALAL_CERTIFICATE', 'Halal certificate', 'turquoise'],
  ['KOSHER_CERTIFICATE', 'Kosher certificate', 'turquoise'],
  ['COA_FORMAT', 'Sample certificate of analysis', 'purple'],
  ['RESIDUE_REPORT', 'Pesticide and heavy metal report', 'purple'],
  ['ORIGIN_DECLARATION', 'Origin declaration', 'green'],
  ['FOREST_OR_HARVEST_PERMIT', 'Forest or harvest permit', 'red'],
  ['DISTRIBUTOR_AUTHORISATION', 'Distributor authorisation', 'yellow'],
  ['INSURANCE', 'Insurance', 'sky'],
  ['SITE_AUDIT', 'Site audit report', 'sky'],
  ['OTHER', 'Other', 'gray'],
] as const satisfies readonly SelectOptionSpec[];

export const EVIDENCE_STATUSES = [
  ['SUBMITTED', 'Waiting for a check', 'yellow'],
  ['VERIFIED', 'Verified', 'green'],
  ['REJECTED', 'Rejected', 'red'],
  ['REVOKED', 'Withdrawn', 'red'],
] as const satisfies readonly SelectOptionSpec[];

export const POLICY_STATUSES = [
  ['DRAFT', 'Draft', 'gray'],
  ['PUBLISHED', 'Published', 'green'],
] as const satisfies readonly SelectOptionSpec[];

export const PRICE_REQUEST_STATUSES = [
  ['DRAFT', 'Draft', 'gray'],
  ['OPEN', 'Open for quotes', 'blue'],
  ['CLOSED', 'Closed for comparison', 'yellow'],
  ['AWARDED', 'Awarded', 'green'],
  ['CANCELLED', 'Cancelled', 'red'],
] as const satisfies readonly SelectOptionSpec[];

export const PRICE_BASES = [
  ['EX_WORKS', 'Ex works', 'gray'],
  ['DELIVERED', 'Delivered to site', 'green'],
  ['CIF_PORT', 'CIF port', 'blue'],
] as const satisfies readonly SelectOptionSpec[];

export const BID_STATUSES = [
  ['CURRENT', 'Current', 'green'],
  ['SUPERSEDED', 'Replaced by a later quote', 'gray'],
  ['LATE', 'Received late', 'orange'],
  ['WITHDRAWN', 'Withdrawn', 'red'],
] as const satisfies readonly SelectOptionSpec[];

export const AWARD_STATUSES = [
  ['PROPOSED', 'Waiting for approval', 'yellow'],
  ['APPROVED', 'Approved', 'green'],
  ['REJECTED', 'Rejected', 'red'],
  ['ORDERED', 'Ordered', 'blue'],
] as const satisfies readonly SelectOptionSpec[];

export const ORDER_STATUSES = [
  ['DRAFT', 'Waiting for approval', 'yellow'],
  ['APPROVED', 'Approved', 'green'],
  ['ISSUED', 'Sent to vendor', 'blue'],
  ['ACKNOWLEDGED', 'Accepted by vendor', 'turquoise'],
  ['PART_RECEIVED', 'Part received', 'orange'],
  ['RECEIVED', 'Received', 'green'],
  ['CLOSED', 'Closed', 'gray'],
  ['CANCELLED', 'Cancelled', 'red'],
] as const satisfies readonly SelectOptionSpec[];

export const LOT_KINDS = [
  ['SAMPLE', 'Sample', 'purple'],
  ['SUPPLY', 'Supply', 'blue'],
] as const satisfies readonly SelectOptionSpec[];

export const LOT_STATUSES = [
  ['QUARANTINE', 'Quarantine', 'yellow'],
  ['RELEASED', 'Released', 'green'],
  ['REJECTED', 'Rejected', 'red'],
  ['RECALLED', 'Recalled', 'red'],
] as const satisfies readonly SelectOptionSpec[];

export const TEST_VERDICTS = [
  ['NOT_TESTED', 'Not tested', 'gray'],
  ['INCOMPLETE', 'Tests missing', 'yellow'],
  ['PASS', 'Pass', 'green'],
  ['FAIL', 'Fail', 'red'],
] as const satisfies readonly SelectOptionSpec[];

export const ORIGIN_TYPES = [
  ['CULTIVATED', 'Cultivated', 'green'],
  ['WILD', 'Wild collected', 'orange'],
  ['UNKNOWN', 'Not known', 'gray'],
] as const satisfies readonly SelectOptionSpec[];

export const SPEC_STATUSES = [
  ['DRAFT', 'Draft', 'gray'],
  ['APPROVED', 'Approved', 'green'],
  ['RETIRED', 'Replaced', 'gray'],
] as const satisfies readonly SelectOptionSpec[];

export const ISSUE_STATUSES = [
  ['OPEN', 'Open', 'red'],
  ['CONTAINED', 'Contained', 'orange'],
  ['ACTION_PLANNED', 'Action planned', 'yellow'],
  ['ACTION_DONE', 'Waiting for the effect check', 'blue'],
  ['CLOSED', 'Closed', 'green'],
] as const satisfies readonly SelectOptionSpec[];

export const ISSUE_SEVERITIES = [
  ['MINOR', 'Minor', 'yellow'],
  ['MAJOR', 'Major', 'orange'],
  ['CRITICAL', 'Critical', 'red'],
] as const satisfies readonly SelectOptionSpec[];

export const ISSUE_CATEGORIES = [
  ['QUALITY', 'Quality', 'purple'],
  ['DELIVERY', 'Delivery', 'blue'],
  ['DOCUMENTS', 'Documents', 'gray'],
  ['ADULTERATION', 'Adulteration', 'red'],
  ['COMMERCIAL', 'Commercial', 'yellow'],
  ['CHANGE_AT_VENDOR', 'Change at the vendor', 'orange'],
] as const satisfies readonly SelectOptionSpec[];

export const AGREEMENT_STATUSES = [
  ['DRAFT', 'Draft', 'gray'],
  ['EXECUTED', 'Signed', 'green'],
  ['NOTICE_GIVEN', 'Notice given', 'orange'],
  ['ENDED', 'Ended', 'red'],
] as const satisfies readonly SelectOptionSpec[];

export const RENEWAL_TYPES = [
  ['AUTOMATIC', 'Renews by itself', 'orange'],
  ['MANUAL', 'Ends unless renewed', 'gray'],
] as const satisfies readonly SelectOptionSpec[];

export const RENEWAL_DECISIONS = [
  ['PENDING', 'Not decided', 'yellow'],
  ['RENEW', 'Renew', 'green'],
  ['RENEGOTIATE', 'Renegotiate', 'blue'],
  ['EXIT', 'Exit', 'red'],
] as const satisfies readonly SelectOptionSpec[];

export const PAYEE_CHANGE_STATUSES = [
  ['REQUESTED', 'Waiting for the call-back check', 'yellow'],
  ['VERIFIED', 'Waiting for the first approval', 'yellow'],
  ['FIRST_APPROVED', 'Waiting for the second approval', 'orange'],
  ['APPLIED', 'Applied', 'green'],
  ['REJECTED', 'Rejected', 'red'],
] as const satisfies readonly SelectOptionSpec[];

export const BILL_KINDS = [
  ['INVOICE', 'Invoice', 'blue'],
  ['CREDIT_NOTE', 'Credit note', 'purple'],
] as const satisfies readonly SelectOptionSpec[];

export const BILL_STATUSES = [
  ['MATCHED', 'Matched', 'green'],
  ['HELD', 'Held', 'red'],
  ['APPROVED', 'Approved to pay', 'turquoise'],
  ['DISPUTED', 'Disputed', 'orange'],
  ['PAID', 'Payment recorded', 'blue'],
  ['CANCELLED', 'Cancelled', 'gray'],
] as const satisfies readonly SelectOptionSpec[];

export const SCORECARD_STATUSES = [
  ['DRAFT', 'Draft', 'gray'],
  ['PUBLISHED', 'Published', 'green'],
] as const satisfies readonly SelectOptionSpec[];
