import type { SelectOptionSpec } from 'src/constants/build-select-options';

import * as values from './vendor-values';

// The one description of every vendor record. Object definitions, GraphQL selections, unique keys
// and form labels are all derived from it, so they cannot drift apart.
export type VendorFieldKind = 'text' | 'number' | 'money' | 'date' | 'dateTime' | 'boolean' | 'select' | 'json' | 'file';

export type VendorFieldSpec = {
  name: string;
  label: string;
  icon: string;
  kind: VendorFieldKind;
  description?: string;
  options?: readonly SelectOptionSpec[];
  defaultValue?: string | number | boolean;
  isUnique?: boolean;
  // Written by actions only; the record page shows it but cannot edit it.
  isSystem?: boolean;
};

export type VendorRelationTarget = VendorObjectName | 'company' | 'product' | 'supplierQuote';

export type VendorRelationSpec = {
  name: string;
  label: string;
  icon: string;
  target: VendorRelationTarget;
  inverseName: string;
  inverseLabel: string;
};

export type VendorObjectSpec = {
  plural: string;
  label: string;
  labelPlural: string;
  icon: string;
  description: string;
  // Records with a running number, e.g. PO-2026-0001.
  numberPrefix?: string;
  fields: readonly VendorFieldSpec[];
  relations: readonly VendorRelationSpec[];
};

export const VENDOR_OBJECT_NAMES = [
  'vendor',
  'vendorApproval',
  'vendorEvidence',
  'vendorPolicy',
  'vendorDecision',
  'priceRequest',
  'vendorAward',
  'purchaseOrder',
  'materialLot',
  'qualitySpec',
  'vendorIssue',
  'vendorAgreement',
  'payeeChange',
  'vendorBill',
  'vendorScorecard',
] as const;

export type VendorObjectName = (typeof VENDOR_OBJECT_NAMES)[number];

type Extra = Partial<Omit<VendorFieldSpec, 'name' | 'label' | 'kind' | 'icon'>>;

const field = (kind: VendorFieldKind, icon: string) => (name: string, label: string, extra: Extra = {}): VendorFieldSpec => ({ name, label, icon, kind, ...extra });
const text = field('text', 'IconAbc');
const number = field('number', 'IconNumbers');
const money = field('money', 'IconCurrencyRupee');
const date = field('date', 'IconCalendar');
const dateTime = field('dateTime', 'IconClock');
const boolean = field('boolean', 'IconToggleLeft');
const json = field('json', 'IconBraces');
const file = field('file', 'IconPaperclip');
const select = (name: string, label: string, options: readonly SelectOptionSpec[], extra: Extra = {}): VendorFieldSpec => ({ name, label, icon: 'IconTag', kind: 'select', options, ...extra });
const system = { isSystem: true } as const;

const vendorRelation = (inverseName: string, inverseLabel: string): VendorRelationSpec => ({ name: 'vendor', label: 'Vendor', icon: 'IconBuildingStore', target: 'vendor', inverseName, inverseLabel });
const productRelation = (inverseName: string, inverseLabel: string): VendorRelationSpec => ({ name: 'product', label: 'Product', icon: 'IconLeaf', target: 'product', inverseName, inverseLabel });

export const VENDOR_SCHEMA: Record<VendorObjectName, VendorObjectSpec> = {
  vendor: {
    plural: 'vendors',
    label: 'Vendor',
    labelPlural: 'Vendors',
    icon: 'IconBuildingStore',
    description: 'The vendor file of a company CTA buys from. Being listed here approves nothing: approval is per product and site',
    fields: [
      select('vendorType', 'Type of vendor', values.VENDOR_TYPES),
      select('identityStatus', 'Identity', values.IDENTITY_STATUSES, { ...system, defaultValue: 'UNVERIFIED' }),
      boolean('onHold', 'On hold', { ...system, defaultValue: false }),
      text('holdReason', 'Why it is on hold', system),
      boolean('isPreferred', 'Preferred', { ...system, defaultValue: false }),
      text('legalName', 'Legal name'),
      text('otherNames', 'Other names'),
      text('countryCode', 'Country'),
      text('gstin', 'GSTIN'),
      text('panNumber', 'PAN'),
      text('udyamNumber', 'Udyam number'),
      select('enterpriseClass', 'Micro, small or medium', values.ENTERPRISE_CLASSES),
      select('enterpriseActivity', 'Udyam activity', values.ENTERPRISE_ACTIVITIES),
      text('fssaiNumber', 'FSSAI number'),
      json('facilities', 'Factories and stores', system),
      json('externalIds', 'Numbers in other systems', system),
      text('identitySource', 'Checked against', system),
      text('identityCheckedBy', 'Identity checked by', system),
      dateTime('identityCheckedAt', 'Identity checked at', system),
      text('identityHash', 'Checked details', { ...system, description: 'Changes to the checked details undo the check' }),
      select('payeeStatus', 'Payee', values.PAYEE_STATUSES, { ...system, defaultValue: 'NOT_SET' }),
      text('payeeReference', 'Payee reference', { ...system, description: 'Masked; the full account stays with accounts' }),
      dateTime('payeeVerifiedAt', 'Payee verified at', system),
      number('score', 'Score', system),
      select('scoreBand', 'Score band', values.SCORE_BANDS, system),
      date('scoreAsOf', 'Score as of', system),
      date('nextReviewOn', 'Next review'),
      boolean('isLegalHold', 'Records on legal hold', { ...system, defaultValue: false }),
    ],
    relations: [{ name: 'company', label: 'Company', icon: 'IconBuildingSkyscraper', target: 'company', inverseName: 'vendorFiles', inverseLabel: 'Vendor file' }],
  },
  vendorApproval: {
    plural: 'vendorApprovals',
    label: 'Vendor approval',
    labelPlural: 'Vendor approvals',
    icon: 'IconShieldCheck',
    description: 'Permission to buy one product from one vendor for one site and period',
    numberPrefix: 'VA',
    fields: [
      select('status', 'Status', values.APPROVAL_STATUSES, { ...system, defaultValue: 'DRAFT' }),
      select('category', 'Category', values.SUPPLY_CATEGORIES),
      text('grade', 'Grade or specification'),
      text('buyingEntity', 'Buying company'),
      text('deliverySite', 'Delivery site'),
      text('supplierSite', 'Vendor site'),
      text('purpose', 'Why we need this vendor'),
      text('alternatives', 'Alternatives considered'),
      number('maxOrderInr', 'Largest order (INR)'),
      number('capacityKgPerMonth', 'Verified capacity (kg a month)'),
      date('validFrom', 'Valid from', system),
      date('validUntil', 'Valid until', system),
      select('riskSupply', 'If supply stops', values.RISK_LEVELS, { ...system, defaultValue: 'UNKNOWN' }),
      select('riskSafety', 'Food safety exposure', values.RISK_LEVELS, { ...system, defaultValue: 'UNKNOWN' }),
      select('riskRegulatory', 'Regulatory exposure', values.RISK_LEVELS, { ...system, defaultValue: 'UNKNOWN' }),
      select('riskReplacement', 'Difficulty of replacing', values.RISK_LEVELS, { ...system, defaultValue: 'UNKNOWN' }),
      number('riskScore', 'Risk score', system),
      select('riskTier', 'Risk tier', values.RISK_TIERS, { ...system, defaultValue: 'UNRATED' }),
      text('riskNote', 'Risk note', system),
      text('requestedBy', 'Requested by account', system),
      text('submittedBy', 'Submitted by account', system),
      dateTime('submittedAt', 'Submitted at', system),
      date('decideBy', 'Decide by', system),
      text('decidedBy', 'Decided by', system),
      dateTime('decidedAt', 'Decided at', system),
      text('decisionNote', 'Decision note', system),
      text('policyKey', 'Policy used', system),
      text('approvedHash', 'Approved scope', { ...system, description: 'Any later edit of the approved scope stops orders until a fresh review' }),
      json('waivers', 'Waivers', system),
      json('manualChecks', 'Outside checks', system),
      json('exitPlan', 'Exit checklist', system),
      text('previousApproval', 'Earlier approval', system),
      text('renewalAskedBy', 'Renewal asked by', system),
    ],
    relations: [vendorRelation('approvals', 'Approvals'), productRelation('vendorApprovals', 'Vendor approvals')],
  },
  vendorEvidence: {
    plural: 'vendorEvidences',
    label: 'Vendor document',
    labelPlural: 'Vendor documents',
    icon: 'IconFileCertificate',
    description: 'A licence, certificate or report from a vendor. It counts only after someone has checked it with its issuer',
    fields: [
      select('evidenceType', 'Type', values.EVIDENCE_TYPES),
      select('status', 'Status', values.EVIDENCE_STATUSES, { ...system, defaultValue: 'SUBMITTED' }),
      text('issuer', 'Issued by'),
      text('referenceNumber', 'Number'),
      text('coversSite', 'Vendor site it covers', { description: 'Empty means every site' }),
      select('coversCategory', 'Category it covers', values.SUPPLY_CATEGORIES),
      date('issuedOn', 'Issued on'),
      date('validUntil', 'Valid until'),
      money('coverAmount', 'Insurance cover'),
      file('file', 'File'),
      text('submittedBy', 'Added by account', system),
      text('checkedWith', 'Checked with', system),
      text('verifiedBy', 'Checked by', system),
      dateTime('verifiedAt', 'Checked at', system),
      text('verifiedHash', 'Checked details', system),
      text('statusNote', 'Note', system),
    ],
    relations: [vendorRelation('evidence', 'Documents'), productRelation('vendorEvidence', 'Vendor documents')],
  },
  vendorPolicy: {
    plural: 'vendorPolicies',
    label: 'Vendor policy',
    labelPlural: 'Vendor policies',
    icon: 'IconGavel',
    description: 'What a vendor must show before approval. Published versions never change',
    fields: [
      number('version', 'Version', system),
      select('status', 'Status', values.POLICY_STATUSES, { ...system, defaultValue: 'DRAFT' }),
      json('rules', 'Rules', system),
      text('rulesHash', 'Rules fingerprint', system),
      date('effectiveFrom', 'In force from', system),
      text('changeNote', 'What changed'),
      json('simulation', 'Effect on current approvals', system),
      text('draftedBy', 'Drafted by account', system),
      text('publishedBy', 'Published by', system),
      dateTime('publishedAt', 'Published at', system),
    ],
    relations: [],
  },
  vendorDecision: {
    plural: 'vendorDecisions',
    label: 'Vendor decision',
    labelPlural: 'Vendor decisions',
    icon: 'IconHistory',
    description: 'History of every step taken on vendor records: who, when, why and under which policy',
    fields: [
      text('action', 'Step', system),
      text('subjectObject', 'Record type', system),
      text('subjectId', 'Record', system),
      text('fromStatus', 'From', system),
      text('toStatus', 'To', system),
      number('versionAfter', 'Version', system),
      text('actor', 'Account', system),
      text('actorName', 'By', system),
      text('reason', 'Reason', system),
      text('policyKey', 'Policy', system),
      json('evidence', 'Grounds', system),
      text('entryHash', 'Fingerprint', system),
      dateTime('decidedAt', 'At', system),
    ],
    relations: [vendorRelation('decisions', 'History')],
  },
  priceRequest: {
    plural: 'priceRequests',
    label: 'Price request',
    labelPlural: 'Price requests',
    icon: 'IconMailQuestion',
    description: 'One product and quantity put to several vendors, compared on landed cost',
    numberPrefix: 'PR',
    fields: [
      select('status', 'Status', values.PRICE_REQUEST_STATUSES, { ...system, defaultValue: 'DRAFT' }),
      select('category', 'Category', values.SUPPLY_CATEGORIES),
      text('grade', 'Grade or specification'),
      number('quantityKg', 'Quantity (kg)'),
      text('deliverySite', 'Delivery site'),
      date('neededBy', 'Needed by'),
      dateTime('closesAt', 'Quotes close at', system),
      number('round', 'Round', { ...system, defaultValue: 1 }),
      json('weights', 'Weights', system),
      json('invitations', 'Vendors asked', system),
      json('clarifications', 'Questions and answers', system),
      json('comparison', 'Comparison', system),
      json('allocations', 'Quantity awarded', system),
      text('ownerName', 'Buyer', system),
      text('statusNote', 'Note', system),
    ],
    relations: [productRelation('priceRequests', 'Price requests')],
  },
  vendorAward: {
    plural: 'vendorAwards',
    label: 'Vendor award',
    labelPlural: 'Vendor awards',
    icon: 'IconAward',
    description: 'The share of a price request given to one vendor',
    numberPrefix: 'AW',
    fields: [
      select('status', 'Status', values.AWARD_STATUSES, { ...system, defaultValue: 'PROPOSED' }),
      number('quantityKg', 'Quantity (kg)', system),
      money('pricePerKg', 'Price per kg', system),
      number('landedPerKgInr', 'Landed cost per kg (INR)', system),
      number('valueInr', 'Value (INR)', system),
      text('justification', 'Why this vendor', system),
      text('proposedBy', 'Proposed by account', system),
      text('decidedBy', 'Decided by', system),
      dateTime('decidedAt', 'Decided at', system),
      text('decisionNote', 'Decision note', system),
      text('approvedHash', 'Approved terms', system),
    ],
    relations: [
      vendorRelation('awards', 'Awards'),
      productRelation('vendorAwards', 'Vendor awards'),
      { name: 'priceRequest', label: 'Price request', icon: 'IconMailQuestion', target: 'priceRequest', inverseName: 'awards', inverseLabel: 'Awards' },
      { name: 'vendorApproval', label: 'Vendor approval', icon: 'IconShieldCheck', target: 'vendorApproval', inverseName: 'awards', inverseLabel: 'Awards' },
      { name: 'supplierQuote', label: 'Supplier quote', icon: 'IconReceipt', target: 'supplierQuote', inverseName: 'awards', inverseLabel: 'Awards' },
    ],
  },
  purchaseOrder: {
    plural: 'purchaseOrders',
    label: 'Purchase order',
    labelPlural: 'Purchase orders',
    icon: 'IconShoppingCart',
    description: 'An order for one product. The CRM never sends it: a person does, then records it here',
    numberPrefix: 'PO',
    fields: [
      select('status', 'Status', values.ORDER_STATUSES, { ...system, defaultValue: 'DRAFT' }),
      text('grade', 'Grade or specification', system),
      number('quantityKg', 'Quantity (kg)', system),
      money('pricePerKg', 'Price per kg', system),
      number('valueInr', 'Value (INR)', system),
      date('deliverBy', 'Deliver by', system),
      text('deliverySite', 'Delivery site', system),
      text('supplierSite', 'Vendor site', system),
      number('paymentDays', 'Payment days', system),
      number('revision', 'Revision', { ...system, defaultValue: 1 }),
      json('revisions', 'Earlier revisions', system),
      text('raisedByName', 'Raised by', system),
      text('raisedBy', 'Raised by account', system),
      text('approvedBy', 'Approved by', system),
      dateTime('approvedAt', 'Approved at', system),
      text('approvedHash', 'Approved terms', system),
      dateTime('issuedAt', 'Sent to vendor at', system),
      dateTime('acknowledgedAt', 'Accepted by vendor at', system),
      number('receivedKg', 'Received (kg)', { ...system, defaultValue: 0 }),
      number('acceptedKg', 'Accepted (kg)', { ...system, defaultValue: 0 }),
      number('billedKg', 'Billed (kg)', { ...system, defaultValue: 0 }),
      json('receipts', 'Receipts by lot', system),
      json('billings', 'Billing by bill', system),
      text('statusNote', 'Note', system),
    ],
    relations: [
      vendorRelation('purchaseOrders', 'Purchase orders'),
      productRelation('purchaseOrders', 'Purchase orders'),
      { name: 'vendorApproval', label: 'Vendor approval', icon: 'IconShieldCheck', target: 'vendorApproval', inverseName: 'purchaseOrders', inverseLabel: 'Purchase orders' },
      { name: 'vendorAward', label: 'Vendor award', icon: 'IconAward', target: 'vendorAward', inverseName: 'purchaseOrders', inverseLabel: 'Purchase orders' },
      { name: 'vendorAgreement', label: 'Agreement', icon: 'IconFileText', target: 'vendorAgreement', inverseName: 'purchaseOrders', inverseLabel: 'Purchase orders' },
    ],
  },
  materialLot: {
    plural: 'materialLots',
    label: 'Material lot',
    labelPlural: 'Material lots',
    icon: 'IconPackage',
    description: 'A sample or delivery from a vendor. It stays in quarantine until quality releases it',
    numberPrefix: 'LOT',
    fields: [
      select('kind', 'Kind', values.LOT_KINDS, system),
      select('status', 'Status', values.LOT_STATUSES, { ...system, defaultValue: 'QUARANTINE' }),
      text('supplierLot', 'Vendor lot number'),
      date('receivedOn', 'Received on', system),
      number('receivedKg', 'Received (kg)', system),
      number('acceptedKg', 'Accepted (kg)', { ...system, defaultValue: 0 }),
      number('rejectedKg', 'Rejected (kg)', { ...system, defaultValue: 0 }),
      number('returnedKg', 'Returned (kg)', { ...system, defaultValue: 0 }),
      text('originPlace', 'Place of origin'),
      text('harvestSeason', 'Harvest season'),
      select('originType', 'Wild or cultivated', values.ORIGIN_TYPES),
      text('specKey', 'Specification used', system),
      json('testResults', 'Test results', system),
      select('testVerdict', 'Test verdict', values.TEST_VERDICTS, { ...system, defaultValue: 'NOT_TESTED' }),
      text('receivedBy', 'Received by', system),
      text('decidedBy', 'Decided by', system),
      dateTime('decidedAt', 'Decided at', system),
      text('statusNote', 'Note', system),
      json('usages', 'Used in', system),
      date('retestOn', 'Test again on'),
      file('certificate', 'Certificate of analysis'),
    ],
    relations: [
      vendorRelation('lots', 'Lots'),
      productRelation('materialLots', 'Material lots'),
      { name: 'purchaseOrder', label: 'Purchase order', icon: 'IconShoppingCart', target: 'purchaseOrder', inverseName: 'lots', inverseLabel: 'Lots' },
      { name: 'vendorApproval', label: 'Vendor approval', icon: 'IconShieldCheck', target: 'vendorApproval', inverseName: 'lots', inverseLabel: 'Lots' },
    ],
  },
  qualitySpec: {
    plural: 'qualitySpecs',
    label: 'Quality specification',
    labelPlural: 'Quality specifications',
    icon: 'IconFlask',
    description: 'Limits that quality has approved for a product. Lots are judged against the approved version',
    fields: [
      number('version', 'Version', system),
      select('status', 'Status', values.SPEC_STATUSES, { ...system, defaultValue: 'DRAFT' }),
      text('market', 'Market or customer rule'),
      json('limits', 'Limits', system),
      text('draftedBy', 'Drafted by account', system),
      text('approvedBy', 'Approved by', system),
      dateTime('approvedAt', 'Approved at', system),
      text('approvedHash', 'Approved limits', system),
    ],
    relations: [productRelation('qualitySpecs', 'Quality specifications')],
  },
  vendorIssue: {
    plural: 'vendorIssues',
    label: 'Vendor issue',
    labelPlural: 'Vendor issues',
    icon: 'IconAlertTriangle',
    description: 'A problem with a vendor or lot, followed until the fix is shown to work',
    numberPrefix: 'VI',
    fields: [
      select('status', 'Status', values.ISSUE_STATUSES, { ...system, defaultValue: 'OPEN' }),
      select('severity', 'Severity', values.ISSUE_SEVERITIES, system),
      select('category', 'Category', values.ISSUE_CATEGORIES),
      text('description', 'What happened'),
      number('quantityKg', 'Quantity affected (kg)'),
      text('containment', 'What was done at once', system),
      text('rootCause', 'Cause', system),
      text('correctiveAction', 'Corrective action', system),
      text('ownerName', 'Owner', system),
      date('dueOn', 'Due on', system),
      text('actionDoneBy', 'Action confirmed by', system),
      text('effectCheck', 'Effect check', system),
      text('effectCheckedBy', 'Effect checked by', system),
      dateTime('closedAt', 'Closed at', system),
      text('openedBy', 'Opened by', system),
    ],
    relations: [
      vendorRelation('issues', 'Issues'),
      { name: 'materialLot', label: 'Material lot', icon: 'IconPackage', target: 'materialLot', inverseName: 'issues', inverseLabel: 'Issues' },
      { name: 'vendorApproval', label: 'Vendor approval', icon: 'IconShieldCheck', target: 'vendorApproval', inverseName: 'issues', inverseLabel: 'Issues' },
    ],
  },
  vendorAgreement: {
    plural: 'vendorAgreements',
    label: 'Vendor agreement',
    labelPlural: 'Vendor agreements',
    icon: 'IconFileText',
    description: 'A signed agreement, its notice deadline and what has been drawn against it',
    numberPrefix: 'AG',
    fields: [
      select('status', 'Status', values.AGREEMENT_STATUSES, { ...system, defaultValue: 'DRAFT' }),
      date('startsOn', 'Starts on'),
      date('endsOn', 'Ends on'),
      number('noticeDays', 'Notice (days)'),
      select('renewalType', 'Renewal', values.RENEWAL_TYPES),
      date('noticeDeadline', 'Notice deadline', system),
      number('paymentDays', 'Payment days'),
      number('ceilingInr', 'Ceiling (INR)'),
      number('drawnInr', 'Drawn (INR)', { ...system, defaultValue: 0 }),
      json('draws', 'Orders drawn', system),
      text('ownerName', 'Decision owner'),
      file('file', 'Signed file'),
      text('signedReference', 'Signed copy', system),
      text('signedHash', 'Signed terms', system),
      text('amends', 'Amends agreement'),
      select('renewalDecision', 'Renewal decision', values.RENEWAL_DECISIONS, { ...system, defaultValue: 'PENDING' }),
      text('decisionNote', 'Decision note', system),
      text('noticeProof', 'Proof of notice', system),
    ],
    relations: [vendorRelation('agreements', 'Agreements')],
  },
  payeeChange: {
    plural: 'payeeChanges',
    label: 'Payee change',
    labelPlural: 'Payee changes',
    icon: 'IconBuildingBank',
    description: 'A request to pay a vendor somewhere new. Checked on a known contact and approved by two people',
    numberPrefix: 'PC',
    fields: [
      select('status', 'Status', values.PAYEE_CHANGE_STATUSES, { ...system, defaultValue: 'REQUESTED' }),
      text('newReference', 'New payee (masked)', system),
      text('requestSource', 'How the request came', system),
      text('contactInRequest', 'Contact given in the request', system),
      text('trustedContact', 'Known contact used for the check', system),
      text('verificationNote', 'What the contact confirmed', system),
      text('requestedBy', 'Entered by account', system),
      text('verifiedBy', 'Checked by account', system),
      text('firstApprovalBy', 'First approval', system),
      text('secondApprovalBy', 'Second approval', system),
      text('decisionNote', 'Note', system),
    ],
    relations: [vendorRelation('payeeChanges', 'Payee changes')],
  },
  vendorBill: {
    plural: 'vendorBills',
    label: 'Vendor bill',
    labelPlural: 'Vendor bills',
    icon: 'IconFileInvoice',
    description: 'A bill matched with the order and the accepted quantity. The CRM records payments but never makes them',
    numberPrefix: 'VB',
    fields: [
      select('kind', 'Kind', values.BILL_KINDS, { ...system, defaultValue: 'INVOICE' }),
      select('status', 'Status', values.BILL_STATUSES, system),
      text('invoiceNumber', 'Vendor invoice number', system),
      date('billDate', 'Bill date', system),
      number('quantityKg', 'Quantity (kg)', system),
      money('pricePerKg', 'Price per kg', system),
      money('amount', 'Amount before tax', system),
      money('taxAmount', 'Tax', system),
      number('matchedKg', 'Matched (kg)', system),
      number('payableAmount', 'Payable now', system),
      number('heldAmount', 'Held', system),
      text('holdReasons', 'Why it is held', system),
      date('acceptedOn', 'Goods accepted on', system),
      date('payBy', 'Pay by', system),
      text('payByRule', 'Reason for the date', system),
      text('originalInvoice', 'Credit against invoice', system),
      json('credits', 'Credits applied', system),
      number('paidAmount', 'Paid so far', system),
      text('recordedBy', 'Entered by', system),
      text('approvedBy', 'Approved by', system),
      dateTime('approvedAt', 'Approved at', system),
      date('paidOn', 'Paid on', system),
      text('paymentReference', 'Payment reference', system),
      text('statusNote', 'Note', system),
      file('file', 'File'),
    ],
    relations: [
      vendorRelation('bills', 'Bills'),
      { name: 'purchaseOrder', label: 'Purchase order', icon: 'IconShoppingCart', target: 'purchaseOrder', inverseName: 'bills', inverseLabel: 'Bills' },
    ],
  },
  vendorScorecard: {
    plural: 'vendorScorecards',
    label: 'Vendor scorecard',
    labelPlural: 'Vendor scorecards',
    icon: 'IconChartBar',
    description: 'How a vendor performed in a period. No score is shown when there is too little data',
    fields: [
      select('status', 'Status', values.SCORECARD_STATUSES, { ...system, defaultValue: 'DRAFT' }),
      date('periodFrom', 'From', system),
      date('periodTo', 'To', system),
      json('metrics', 'Measures', system),
      number('coverage', 'Share of weight with data (%)', system),
      number('score', 'Score', system),
      select('band', 'Band', values.SCORE_BANDS, system),
      json('disputes', 'Disputes', system),
      json('improvementPlan', 'Improvement plan', system),
      text('draftedBy', 'Drafted by account', system),
      text('publishedBy', 'Published by', system),
    ],
    relations: [vendorRelation('scorecards', 'Scorecards')],
  },
};

// Every vendor record carries these; the action engine depends on them.
export const COMMON_FIELDS: readonly VendorFieldSpec[] = [
  text('createKey', 'Record key', { ...system, isUnique: true }),
  number('stateVersion', 'Record version', { ...system, defaultValue: 1 }),
  json('actionLog', 'Step log', system),
];

export const NUMBER_FIELD: VendorFieldSpec = text('number', 'Number', { ...system, isUnique: true });

// Added to the CRM's existing supplier quotes so one quote list serves sales and purchasing.
export const SUPPLIER_QUOTE_FIELDS: readonly VendorFieldSpec[] = [
  select('bidStatus', 'Quote status', values.BID_STATUSES, system),
  number('revision', 'Revision', system),
  text('grade', 'Grade or specification'),
  select('priceBasis', 'Price basis', values.PRICE_BASES),
  money('freightTotal', 'Freight for the quantity'),
  money('otherCharges', 'Other charges for the quantity'),
  number('dutyPercent', 'Customs duty (%)'),
  number('moqKg', 'Minimum order (kg)'),
  number('leadTimeDays', 'Lead time (days)'),
  number('paymentDays', 'Payment days'),
  date('validUntil', 'Valid until'),
  boolean('isCoaOffered', 'Sends a COA with each lot', { defaultValue: false }),
  boolean('isSampleOffered', 'Offers a sample', { defaultValue: false }),
  number('landedPerKgInr', 'Landed cost per kg (INR)', system),
  dateTime('receivedAt', 'Received at', system),
];

export const SUPPLIER_QUOTE_RELATIONS: readonly VendorRelationSpec[] = [
  vendorRelation('quotes', 'Quotes'),
  { name: 'priceRequest', label: 'Price request', icon: 'IconMailQuestion', target: 'priceRequest', inverseName: 'quotes', inverseLabel: 'Quotes' },
];

export const vendorObjectFields = (objectName: VendorObjectName): readonly VendorFieldSpec[] => [
  ...(VENDOR_SCHEMA[objectName].numberPrefix === undefined ? [] : [NUMBER_FIELD]),
  ...VENDOR_SCHEMA[objectName].fields,
  ...COMMON_FIELDS,
];

export const vendorUniqueFields = (objectName: VendorObjectName) =>
  vendorObjectFields(objectName).filter((spec) => spec.isUnique === true).map((spec) => spec.name);

const selectionOf = (spec: VendorFieldSpec) =>
  spec.kind === 'money' ? `${spec.name} { amountMicros currencyCode }` : spec.kind === 'file' ? `${spec.name} { fileId label extension }` : spec.name;

export const fieldSelection = (fields: readonly VendorFieldSpec[], relations: readonly VendorRelationSpec[]) =>
  [...fields.map(selectionOf), ...relations.map((relation) => `${relation.name}Id`)].join(' ');

export const VENDOR_GRAPHQL_OBJECTS = Object.fromEntries(
  VENDOR_OBJECT_NAMES.map((objectName) => [
    objectName,
    { singular: objectName, plural: VENDOR_SCHEMA[objectName].plural, selection: `id name createdAt ${fieldSelection(vendorObjectFields(objectName), VENDOR_SCHEMA[objectName].relations)}` },
  ]),
) as Record<VendorObjectName, { singular: string; plural: string; selection: string }>;
