import type { CrmGateway, CrmRecord } from 'src/domain/crm-gateway.type';

import { fingerprint } from './fingerprint';
import { dateOf, textOf } from './record-values';
import type { RiskTier } from './vendor-risk';

export type RequirementCheck = 'IDENTITY' | 'VENDOR_TYPE' | 'NOT_ON_HOLD' | 'NO_BLOCKING_ISSUE' | 'RISK_RATED' | 'PRICED_QUOTE' | 'PRICE_IN_RANGE' | 'SAMPLE_PASSED';

export type PolicyRequirement = {
  code: string;
  label: string;
  // Either a built-in check, or evidence of any one of these types.
  check?: RequirementCheck;
  anyEvidence?: string[];
  categories?: string[];
  exceptVendorTypes?: string[];
  onlyVendorTypes?: string[];
  minimumTier?: Exclude<RiskTier, 'UNRATED'>;
  onlyRestrictedPlants?: boolean;
  // Settled when the vendor is approved; not asked again for each order.
  isEntryOnly?: boolean;
  isWaivable: boolean;
};

export type PolicyRules = {
  allowedVendorTypes: Record<string, string[]>;
  requirements: PolicyRequirement[];
  restrictedPlants: string[];
  priceTolerancePercent: number;
  quotesNeededForPriceCheck: number;
  quoteAgeDays: number;
  approvalDays: Record<Exclude<RiskTier, 'UNRATED'>, number>;
  decideWithinDays: number;
  scoreBands: { good: number; watch: number };
  billPriceTolerancePercent: number;
};

const INGREDIENTS = ['RAW_BOTANICAL', 'FINISHED_EXTRACT', 'OLEORESIN_OR_OIL', 'ISOLATE', 'VALUE_ADDED_SPICE'];
const PROCESSED = ['FINISHED_EXTRACT', 'OLEORESIN_OR_OIL', 'ISOLATE', 'VALUE_ADDED_SPICE'];
const FARMERS = ['GROWER', 'PLANTER'];

// A starting point for the owner to edit and publish as his own version. The plant list is from
// India's export-restricted wild species; quality confirms it before relying on it.
export const DEFAULT_POLICY_RULES: PolicyRules = {
  allowedVendorTypes: {
    RAW_BOTANICAL: ['GROWER', 'PLANTER', 'FARMER_PRODUCER_ORGANISATION', 'COOPERATIVE', 'RAW_TRADER', 'MARKET_AGENT', 'AGGREGATOR', 'IMPORTER'],
    FINISHED_EXTRACT: ['EXTRACT_MANUFACTURER', 'DISTRIBUTOR'],
    OLEORESIN_OR_OIL: ['OLEORESIN_MANUFACTURER', 'DISTILLER', 'EXTRACT_MANUFACTURER', 'DISTRIBUTOR'],
    ISOLATE: ['ISOLATE_MANUFACTURER', 'IMPORTER', 'DISTRIBUTOR'],
    VALUE_ADDED_SPICE: ['SPICE_PROCESSOR', 'FARMER_PRODUCER_ORGANISATION', 'COOPERATIVE', 'EXTRACT_MANUFACTURER'],
    PACKAGING: ['PACKAGING_SUPPLIER', 'DISTRIBUTOR'],
    SERVICE: ['LABORATORY', 'SERVICE_PROVIDER'],
  },
  requirements: [
    { code: 'IDENTITY', label: 'Legal identity checked', check: 'IDENTITY', isWaivable: false },
    { code: 'VENDOR_TYPE', label: 'Right kind of vendor for this category', check: 'VENDOR_TYPE', isWaivable: false },
    { code: 'NOT_ON_HOLD', label: 'Vendor is not on hold', check: 'NOT_ON_HOLD', isWaivable: false },
    { code: 'NO_BLOCKING_ISSUE', label: 'No open major or critical issue', check: 'NO_BLOCKING_ISSUE', isWaivable: false },
    { code: 'RISK_RATED', label: 'Risk rated', check: 'RISK_RATED', isWaivable: false },
    { code: 'PRICED_QUOTE', label: 'Complete priced quote', check: 'PRICED_QUOTE', isEntryOnly: true, isWaivable: true },
    { code: 'PRICE_IN_RANGE', label: 'Price near the middle of recent quotes', check: 'PRICE_IN_RANGE', isEntryOnly: true, isWaivable: true },
    { code: 'SAMPLE_PASSED', label: 'Sample tested and released by quality', check: 'SAMPLE_PASSED', categories: INGREDIENTS, isWaivable: false },
    { code: 'TAX_REGISTRATION', label: 'GST or tax registration', anyEvidence: ['TAX_REGISTRATION'], exceptVendorTypes: FARMERS, isWaivable: true },
    { code: 'FOOD_LICENCE', label: 'FSSAI licence', anyEvidence: ['FOOD_LICENCE'], categories: INGREDIENTS, exceptVendorTypes: [...FARMERS, 'IMPORTER'], isWaivable: false },
    { code: 'PROCESS_CERTIFICATE', label: 'GMP or food safety certificate', anyEvidence: ['GMP_CERTIFICATE', 'FOOD_SAFETY_CERTIFICATE'], categories: PROCESSED, isWaivable: true },
    { code: 'COA_FORMAT', label: 'Sample certificate of analysis from the maker', anyEvidence: ['COA_FORMAT'], categories: PROCESSED, isWaivable: false },
    { code: 'ORIGIN', label: 'Origin declaration', anyEvidence: ['ORIGIN_DECLARATION'], categories: ['RAW_BOTANICAL'], isWaivable: true },
    { code: 'RESIDUE_REPORT', label: 'Pesticide and heavy metal report', anyEvidence: ['RESIDUE_REPORT'], categories: INGREDIENTS, minimumTier: 'HIGH', isWaivable: false },
    { code: 'AUTHORISATION', label: "Maker's authorisation for the distributor", anyEvidence: ['DISTRIBUTOR_AUTHORISATION'], onlyVendorTypes: ['DISTRIBUTOR'], isWaivable: false },
    { code: 'HARVEST_PERMIT', label: 'Permit for a restricted plant', anyEvidence: ['FOREST_OR_HARVEST_PERMIT'], onlyRestrictedPlants: true, isWaivable: false },
  ],
  restrictedPlants: [
    'Rauvolfia serpentina', 'Saussurea costus', 'Picrorhiza kurrooa', 'Nardostachys grandiflora', 'Swertia chirata', 'Coscinium fenestratum',
    'Pterocarpus santalinus', 'Podophyllum hexandrum', 'Taxus wallichiana', 'Aquilaria malaccensis', 'Coptis teeta', 'Aconitum',
  ],
  priceTolerancePercent: 10,
  quotesNeededForPriceCheck: 3,
  quoteAgeDays: 180,
  approvalDays: { LOW: 365, MEDIUM: 365, HIGH: 180 },
  decideWithinDays: 7,
  scoreBands: { good: 75, watch: 50 },
  billPriceTolerancePercent: 0,
};

export type VendorPolicy = { key: string; version: number; rules: PolicyRules };

export const DEFAULT_POLICY: VendorPolicy = { key: 'built-in@1', version: 0, rules: DEFAULT_POLICY_RULES };

export const policyRulesHash = (rules: unknown) => fingerprint(rules);

const isStringList = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === 'string');
const isPercent = (value: unknown) => typeof value === 'number' && value >= 0 && value <= 100;
const KNOWN_CHECKS: readonly string[] = ['IDENTITY', 'VENDOR_TYPE', 'NOT_ON_HOLD', 'NO_BLOCKING_ISSUE', 'RISK_RATED', 'PRICED_QUOTE', 'PRICE_IN_RANGE', 'SAMPLE_PASSED'];
// Without these the word "approved" would mean nothing, so no version may leave them out or waive them.
const PERMANENT_CHECKS: readonly RequirementCheck[] = ['IDENTITY', 'VENDOR_TYPE', 'NOT_ON_HOLD', 'NO_BLOCKING_ISSUE', 'RISK_RATED'];

export const policyProblems = (candidate: unknown): string[] => {
  const rules = candidate as Partial<PolicyRules> | null;
  if (rules === null || typeof rules !== 'object') return ['The rules are not readable'];
  const problems: string[] = [];
  const requirements = Array.isArray(rules.requirements) ? rules.requirements : [];

  if (requirements.length === 0) problems.push('There are no requirements');
  if (new Set(requirements.map((requirement) => requirement.code)).size !== requirements.length) problems.push('Two requirements share a code');
  for (const requirement of requirements) {
    if (textOf(requirement.code) === undefined || textOf(requirement.label) === undefined) problems.push('A requirement has no code or label');
    const hasCheck = requirement.check !== undefined && KNOWN_CHECKS.includes(requirement.check);
    const hasEvidence = isStringList(requirement.anyEvidence) && requirement.anyEvidence.length > 0;
    if (hasCheck === hasEvidence) problems.push(`${requirement.code}: give either a known check or evidence types`);
    if (typeof requirement.isWaivable !== 'boolean') problems.push(`${requirement.code}: say whether it can be waived`);
  }
  for (const check of PERMANENT_CHECKS) {
    const found = requirements.find((requirement) => requirement.check === check);
    const isNarrowed = found !== undefined && (found.categories ?? found.exceptVendorTypes ?? found.onlyVendorTypes ?? found.minimumTier ?? found.onlyRestrictedPlants ?? found.isEntryOnly) !== undefined;
    if (found === undefined || found.isWaivable || isNarrowed) problems.push(`${check} must stay, for every vendor, and cannot be waived`);
  }
  if (rules.allowedVendorTypes === undefined || !Object.values(rules.allowedVendorTypes).every(isStringList)) problems.push('The allowed vendor types are not readable');
  if (!isStringList(rules.restrictedPlants)) problems.push('The restricted plant list is not readable');
  if (!isPercent(rules.priceTolerancePercent) || !isPercent(rules.billPriceTolerancePercent)) problems.push('Tolerances must be between 0 and 100 percent');
  for (const [label, value] of [['quotes needed', rules.quotesNeededForPriceCheck], ['quote age', rules.quoteAgeDays], ['decision days', rules.decideWithinDays]] as const) {
    if (!Number.isInteger(value) || Number(value) < 1) problems.push(`The ${label} must be a whole number of 1 or more`);
  }
  const days = rules.approvalDays;
  if (days === undefined || ![days.LOW, days.MEDIUM, days.HIGH].every((value) => Number.isInteger(value) && value >= 1 && value <= 1095)) problems.push('An approval lasts between 1 and 1095 days');
  if (rules.scoreBands === undefined || !(rules.scoreBands.good > rules.scoreBands.watch && rules.scoreBands.watch > 0)) problems.push('The score bands are not in order');
  return [...new Set(problems)];
};

const toPolicy = (record: CrmRecord): VendorPolicy => ({ key: String(record.createKey), version: Number(record.version ?? 0), rules: record.rules as PolicyRules });

// Published text that no longer matches its fingerprint is ignored rather than trusted.
const isIntact = (record: CrmRecord) => record.status === 'PUBLISHED' && record.rulesHash === policyRulesHash(record.rules) && policyProblems(record.rules).length === 0;

export const currentPolicy = (records: readonly CrmRecord[], today: string): VendorPolicy =>
  records
    .filter((record) => isIntact(record) && (dateOf(record.effectiveFrom) ?? '9999-12-31') <= today)
    .sort((left, right) => Number(right.version ?? 0) - Number(left.version ?? 0))
    .map(toPolicy)[0] ?? DEFAULT_POLICY;

export const loadPolicies = async (gateway: CrmGateway) => gateway.listRecords('vendorPolicy', 200);

export const findPolicy = (records: readonly CrmRecord[], key: string | undefined): VendorPolicy | undefined =>
  key === DEFAULT_POLICY.key ? DEFAULT_POLICY : records.filter((record) => record.createKey === key && isIntact(record)).map(toPolicy)[0];
