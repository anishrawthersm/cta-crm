import type { CrmGateway, CrmRecord } from 'src/domain/crm-gateway.type';
import { indiaDate } from 'src/domain/product-documents';

import { fingerprint } from './fingerprint';
import { addDays, dateOf, labelOf, listOf, median, moneyOf, numberOf, round, sameText, textOf } from './record-values';
import { evidenceRefusal } from './vendor-evidence';
import { isIdentityVerified } from './vendor-identity';
import { currentPolicy, findPolicy, loadPolicies, type PolicyRequirement, type VendorPolicy } from './vendor-policy';
import { RISK_TIER_ORDER, type RiskTier } from './vendor-risk';
import { EVIDENCE_TYPES, SUPPLY_CATEGORIES, VENDOR_TYPES } from '../schema/vendor-values';

export type Waiver = { code: string; reason: string; controls: string; validUntil: string; requestedBy: string; requestedByName: string; approvedBy: string | null; approvedByName: string | null; approvedAt: string | null };

export type RequirementResult = { code: string; label: string; status: 'MET' | 'MISSING' | 'WAIVED'; detail: string; isWaivable: boolean; isEntryOnly: boolean; evidenceIds: string[] };

export type ApprovalFacts = {
  approval: CrmRecord;
  vendor: CrmRecord;
  product: CrmRecord | undefined;
  evidence: readonly CrmRecord[];
  issues: readonly CrmRecord[];
  lots: readonly CrmRecord[];
  quotes: readonly CrmRecord[];
  policy: VendorPolicy;
};

export const BLOCKING_SEVERITIES: readonly string[] = ['MAJOR', 'CRITICAL'];

export const quotePriceInr = (quote: CrmRecord): number | undefined => {
  const landed = numberOf(quote.landedPerKgInr);
  if (landed !== undefined && landed > 0) return landed;
  const price = moneyOf(quote.pricePerKg);
  return price?.currency === 'INR' && price.amount > 0 ? price.amount : undefined;
};

const isLiveQuote = (quote: CrmRecord, today: string, ageDays: number) =>
  !['SUPERSEDED', 'LATE', 'WITHDRAWN'].includes(String(quote.bidStatus ?? 'CURRENT')) && (dateOf(quote.quotedOn) ?? '') >= addDays(today, -ageDays) && (dateOf(quote.validUntil) ?? '9999-12-31') >= today;

const quoteGaps = (quote: CrmRecord) => [
  ...(quotePriceInr(quote) === undefined && moneyOf(quote.pricePerKg) === undefined ? ['price'] : []),
  ...(numberOf(quote.quantityKg) === undefined && numberOf(quote.moqKg) === undefined ? ['quantity'] : []),
  ...(numberOf(quote.leadTimeDays) === undefined ? ['lead time'] : []),
  ...(quote.isCoaOffered === true ? [] : ['a COA with each lot']),
  ...(quote.isSampleOffered === true ? [] : ['a sample']),
];

const isRestrictedPlant = (product: CrmRecord | undefined, plants: readonly string[]) => {
  const names = `${String(product?.botanical ?? '')} ${String(product?.name ?? '')}`.toLowerCase();
  return plants.some((plant) => names.includes(plant.toLowerCase()));
};

const applies = (requirement: PolicyRequirement, { approval, vendor, product, policy }: ApprovalFacts) => {
  const tier = String(approval.riskTier ?? 'UNRATED') as RiskTier;
  if (requirement.categories !== undefined && !requirement.categories.includes(String(approval.category))) return false;
  if (requirement.exceptVendorTypes?.includes(String(vendor.vendorType))) return false;
  if (requirement.onlyVendorTypes !== undefined && !requirement.onlyVendorTypes.includes(String(vendor.vendorType))) return false;
  if (requirement.minimumTier !== undefined && RISK_TIER_ORDER[tier] < RISK_TIER_ORDER[requirement.minimumTier]) return false;
  return !(requirement.onlyRestrictedPlants === true && !isRestrictedPlant(product, policy.rules.restrictedPlants));
};

type Outcome = { isMet: boolean; detail: string; evidenceIds?: string[] };

const checkOutcome = (check: NonNullable<PolicyRequirement['check']>, facts: ApprovalFacts, today: string): Outcome => {
  const { approval, vendor, issues, lots, quotes, policy } = facts;
  const vendorQuotes = quotes.filter((quote) => (quote.vendorId === vendor.id || (textOf(vendor.companyId) !== undefined && quote.supplierId === vendor.companyId)) && isLiveQuote(quote, today, policy.rules.quoteAgeDays));

  switch (check) {
    case 'IDENTITY':
      return isIdentityVerified(vendor)
        ? { isMet: true, detail: `Checked against ${textOf(vendor.identitySource) ?? 'the register'}` }
        : { isMet: false, detail: vendor.identityStatus === 'VERIFIED' ? 'The legal details changed after they were checked. Check them again' : 'Check the legal details against the register' };
    case 'VENDOR_TYPE': {
      const type = labelOf(VENDOR_TYPES, vendor.vendorType);
      const category = labelOf(SUPPLY_CATEGORIES, approval.category);
      if (textOf(vendor.vendorType) === undefined) return { isMet: false, detail: 'Choose the type of vendor' };
      return policy.rules.allowedVendorTypes[String(approval.category)]?.includes(String(vendor.vendorType)) ? { isMet: true, detail: type } : { isMet: false, detail: `${type} is not accepted for ${category.toLowerCase()}` };
    }
    case 'NOT_ON_HOLD':
      return vendor.onHold === true ? { isMet: false, detail: `On hold: ${textOf(vendor.holdReason) ?? 'no reason given'}` } : { isMet: true, detail: 'Not on hold' };
    case 'NO_BLOCKING_ISSUE': {
      const blocking = issues.filter((issue) => issue.vendorId === vendor.id && issue.status !== 'CLOSED' && BLOCKING_SEVERITIES.includes(String(issue.severity)) && (textOf(issue.vendorApprovalId) === undefined || issue.vendorApprovalId === approval.id));
      return blocking.length === 0 ? { isMet: true, detail: 'None open' } : { isMet: false, detail: `Open: ${blocking.map((issue) => textOf(issue.name) ?? issue.id).join('; ')}` };
    }
    case 'RISK_RATED':
      return approval.riskTier === 'LOW' || approval.riskTier === 'MEDIUM' || approval.riskTier === 'HIGH'
        ? { isMet: true, detail: `${String(approval.riskTier).toLowerCase()} risk, score ${String(approval.riskScore)}` }
        : { isMet: false, detail: 'Answer all four risk questions' };
    case 'PRICED_QUOTE': {
      if (vendorQuotes.length === 0) return { isMet: false, detail: `No quote from this vendor in the last ${policy.rules.quoteAgeDays} days` };
      const gaps = vendorQuotes.map(quoteGaps).sort((left, right) => left.length - right.length)[0] as string[];
      return gaps.length === 0 ? { isMet: true, detail: 'Quote is complete' } : { isMet: false, detail: `The quote does not give ${gaps.join(', ')}` };
    }
    case 'PRICE_IN_RANGE': {
      const latest = [...vendorQuotes].sort((left, right) => String(right.quotedOn ?? '').localeCompare(String(left.quotedOn ?? ''))).map(quotePriceInr).find((price) => price !== undefined);
      if (latest === undefined) return { isMet: false, detail: 'No price in rupees to compare' };
      const prices = quotes.filter((quote) => isLiveQuote(quote, today, policy.rules.quoteAgeDays)).flatMap((quote) => quotePriceInr(quote) ?? []);
      if (prices.length < policy.rules.quotesNeededForPriceCheck) return { isMet: true, detail: `Only ${prices.length} recent ${prices.length === 1 ? 'quote' : 'quotes'}, too few to compare` };
      const middle = median(prices) as number;
      const difference = round(((latest - middle) / middle) * 100, 1);
      return Math.abs(difference) <= policy.rules.priceTolerancePercent
        ? { isMet: true, detail: `${difference}% from the middle price of ₹${round(middle)}` }
        : { isMet: false, detail: `${Math.abs(difference)}% ${difference > 0 ? 'above' : 'below'} the middle price of ₹${round(middle)}; the limit is ${policy.rules.priceTolerancePercent}%` };
    }
    case 'SAMPLE_PASSED': {
      const samples = lots.filter((lot) => lot.vendorId === vendor.id && lot.kind === 'SAMPLE' && (lot.productId ?? null) === (approval.productId ?? null));
      if (samples.some((lot) => lot.status === 'RELEASED')) return { isMet: true, detail: 'Sample released' };
      return { isMet: false, detail: samples.length === 0 ? 'No sample received yet' : samples.some((lot) => lot.status === 'QUARANTINE') ? 'Sample is waiting for its test result' : 'The sample was rejected' };
    }
  }
};

const evidenceOutcome = (types: readonly string[], facts: ApprovalFacts, today: string): Outcome => {
  const candidates = facts.evidence.filter((item) => types.includes(String(item.evidenceType)));
  const scope = { vendorId: facts.vendor.id, productId: facts.approval.productId, supplierSite: facts.approval.supplierSite, category: facts.approval.category };
  const refusals = candidates.map((item) => ({ item, refusal: evidenceRefusal(item, scope, today) }));
  const valid = refusals.find(({ refusal }) => refusal === undefined)?.item;
  if (valid !== undefined) return { isMet: true, detail: `${textOf(valid.name) ?? 'Document'}${dateOf(valid.validUntil) === undefined ? '' : `, valid until ${dateOf(valid.validUntil)}`}`, evidenceIds: [valid.id] };
  return { isMet: false, detail: refusals[0]?.refusal ?? `Ask the vendor for: ${types.map((type) => labelOf(EVIDENCE_TYPES, type)).join(' or ')}` };
};

export const evaluateRequirements = (facts: ApprovalFacts, today: string): RequirementResult[] => {
  const waivers = listOf<Waiver>(facts.approval.waivers);

  return facts.policy.rules.requirements
    .filter((requirement) => applies(requirement, facts))
    .map((requirement) => {
      const outcome = requirement.check === undefined ? evidenceOutcome(requirement.anyEvidence ?? [], facts, today) : checkOutcome(requirement.check, facts, today);
      const base = { code: requirement.code, label: requirement.label, isWaivable: requirement.isWaivable, isEntryOnly: requirement.isEntryOnly === true, evidenceIds: outcome.evidenceIds ?? [] };
      if (outcome.isMet) return { ...base, status: 'MET' as const, detail: outcome.detail };
      const waiver = requirement.isWaivable ? waivers.find((candidate) => candidate.code === requirement.code && candidate.approvedBy !== null && candidate.validUntil >= today) : undefined;
      return waiver === undefined ? { ...base, status: 'MISSING' as const, detail: outcome.detail } : { ...base, status: 'WAIVED' as const, detail: `Waived until ${waiver.validUntil}: ${waiver.reason}` };
    });
};

export const missingRequirements = (results: readonly RequirementResult[]) => results.filter((result) => result.status === 'MISSING');

export const approvalHash = (approval: Record<string, unknown>) =>
  fingerprint({
    vendorId: approval.vendorId ?? null,
    productId: approval.productId ?? null,
    category: approval.category ?? null,
    grade: textOf(approval.grade) ?? null,
    buyingEntity: textOf(approval.buyingEntity) ?? null,
    deliverySite: textOf(approval.deliverySite) ?? null,
    supplierSite: textOf(approval.supplierSite) ?? null,
    maxOrderInr: numberOf(approval.maxOrderInr) ?? null,
    capacityKgPerMonth: numberOf(approval.capacityKgPerMonth) ?? null,
    validFrom: dateOf(approval.validFrom) ?? null,
    validUntil: dateOf(approval.validUntil) ?? null,
  });

export type PurchaseScope = { vendorId: string; productId: string; deliverySite: string; supplierSite?: string; valueInr: number | undefined };

// Asked again at every purchase step: a stored "approved" is never enough on its own.
export const purchaseRefusals = (facts: ApprovalFacts, scope: PurchaseScope, today: string): string[] => {
  const { approval, vendor } = facts;
  const refusals: string[] = [];
  const maximum = numberOf(approval.maxOrderInr);

  if (approval.status !== 'ACTIVE') refusals.push(`The vendor approval is ${String(approval.status ?? 'missing').toLowerCase().replace(/_/g, ' ')}`);
  else if (approval.approvedHash !== approvalHash(approval)) refusals.push('The approved scope was edited after approval. Send it for a fresh review');
  if (approval.vendorId !== scope.vendorId) refusals.push('The approval is for another vendor');
  if (approval.productId !== scope.productId) refusals.push('The approval is for another product');
  if (!sameText(approval.deliverySite, scope.deliverySite)) refusals.push(`The approval is for delivery to ${textOf(approval.deliverySite) ?? 'another site'}, not ${scope.deliverySite}`);
  if (textOf(approval.supplierSite) !== undefined && !sameText(approval.supplierSite, scope.supplierSite)) refusals.push(`The approval is for the vendor's ${String(approval.supplierSite)} site only`);
  if (approval.status === 'ACTIVE' && (dateOf(approval.validFrom) ?? '9999-12-31') > today) refusals.push('The approval has not started yet');
  if (approval.status === 'ACTIVE' && (dateOf(approval.validUntil) ?? '0000-01-01') < today) refusals.push(`The approval ended on ${dateOf(approval.validUntil) ?? 'an unknown date'}`);
  if (scope.valueInr === undefined) refusals.push('The order cannot be valued in rupees. Set the exchange rate first');
  else if (maximum !== undefined && scope.valueInr > maximum) refusals.push(`The order of ₹${round(scope.valueInr)} is above the approved limit of ₹${maximum}`);
  if (vendor.scoreBand === 'STOP') refusals.push('The latest scorecard stops new orders from this vendor');

  return [...refusals, ...missingRequirements(evaluateRequirements(facts, today)).filter((missing) => !missing.isEntryOnly).map((missing) => `${missing.label}: ${missing.detail}`)];
};

export const loadApprovalFacts = async (gateway: CrmGateway, approval: CrmRecord, now: Date, options: { useApprovedPolicy?: boolean } = {}): Promise<ApprovalFacts | undefined> => {
  const vendorId = textOf(approval.vendorId);
  const vendor = vendorId === undefined ? undefined : await gateway.findRecord('vendor', vendorId);
  if (vendor === undefined) return undefined;

  const productId = textOf(approval.productId);
  const [product, evidence, issues, lots, quotes, policies] = await Promise.all([
    productId === undefined ? undefined : gateway.findRecord('product', productId),
    gateway.listRecordsWhere('vendorEvidence', { vendorId: { eq: vendor.id } }, 500),
    gateway.listRecordsWhere('vendorIssue', { vendorId: { eq: vendor.id } }, 500),
    gateway.listRecordsWhere('materialLot', { vendorId: { eq: vendor.id } }, 1000),
    productId === undefined ? [] : gateway.listRecordsWhere('supplierQuote', { productId: { eq: productId } }, 500),
    loadPolicies(gateway),
  ]);
  const current = currentPolicy(policies, indiaDate(now));
  const policy = options.useApprovedPolicy === true ? (findPolicy(policies, textOf(approval.policyKey)) ?? current) : current;

  return { approval, vendor, product, evidence, issues, lots, quotes, policy };
};
