import { InMemoryCrmGateway } from 'src/domain/testing/in-memory-crm-gateway';
import { executeVendorAction } from 'src/vendors/actions';
import type { ActionContext, VendorActionResult } from 'src/vendors/actions/vendor-action.types';
import type { Actor } from 'src/vendors/domain/vendor-team';
import type { CommandResult } from 'src/domain/command-result';

export const BUYER: Actor = { id: 'workspaceMember:buyer', name: 'Test Buyer', email: 'buyer@example.com', isPerson: true };
export const APPROVER: Actor = { id: 'workspaceMember:approver', name: 'Test Approver', email: 'approver@example.com', isPerson: true };
export const QUALITY: Actor = { id: 'workspaceMember:quality', name: 'Test Quality', email: 'quality@example.com', isPerson: true };
export const FINANCE: Actor = { id: 'workspaceMember:finance', name: 'Test Finance', email: 'finance@example.com', isPerson: true };
export const SECOND_FINANCE: Actor = { id: 'workspaceMember:finance-2', name: 'Second Finance', email: 'finance2@example.com', isPerson: true };
export const AGENT: Actor = { id: 'system', name: 'CRM', isPerson: false };

export const NOW = new Date('2027-01-10T06:00:00Z');

export type VendorTestKit = {
  gateway: InMemoryCrmGateway;
  settings: { now: Date };
  context: (actor?: Actor) => ActionContext;
  act: (actor: Actor, action: string, input?: Record<string, unknown>, recordId?: string, extra?: { requestKey?: string; expectedVersion?: number }) => Promise<CommandResult<VendorActionResult>>;
  must: (actor: Actor, action: string, input?: Record<string, unknown>, recordId?: string) => Promise<VendorActionResult>;
};

export const createKit = (overrides: Partial<ActionContext['settings']> = {}): VendorTestKit => {
  const gateway = new InMemoryCrmGateway();
  const settings = { now: NOW };
  const context = (actor: Actor = BUYER): ActionContext => ({
    gateway,
    actor,
    now: settings.now,
    team: { approver: ['approver@example.com'], quality: ['quality@example.com'], finance: ['finance@example.com', 'finance2@example.com'], buyer: ['buyer@example.com'] },
    settings: { fxRatesToInr: { INR: 1, USD: 80 }, fxRatesAsOf: '2027-01-09', buyingEntity: 'CTA', deliverySites: [], ...overrides },
  });
  const act: VendorTestKit['act'] = (actor, action, input = {}, recordId = undefined, extra = {}) =>
    executeVendorAction({ action, input, ...(recordId === undefined ? {} : { recordId }), ...extra }, context(actor));
  const must: VendorTestKit['must'] = async (actor, action, input, recordId) => {
    const result = await act(actor, action, input, recordId);
    if (!result.ok) throw new Error(`${action}: ${result.code} ${result.message}`);
    return result;
  };
  return { gateway, settings, context, act, must };
};

export const VALID_GSTIN = '29AAGCB7383J1Z4';

export const addVendor = async (kit: VendorTestKit, name: string, details: Record<string, unknown> = {}) => {
  const company = kit.gateway.seed('company', { name, partyType: 'SUPPLIER' });
  const vendor = await kit.must(BUYER, 'create-vendor', { companyId: company.id, vendorType: 'GROWER', legalName: `${name} Private Limited`, countryCode: 'IN', panNumber: `AAA${'CFGHJLP'[name.length % 7]}${name[0]?.toUpperCase()}${String(1000 + name.length)}K`, ...details });
  await kit.must(BUYER, 'check-identity', { outcome: 'VERIFIED', source: 'GST portal' }, vendor.recordId);
  return { vendorId: vendor.recordId, companyId: company.id };
};

export const addProduct = (kit: VendorTestKit, name: string, botanical = 'Bacopa monnieri') => kit.gateway.seed('product', { name, botanical }).id;

export const addQuote = (kit: VendorTestKit, vendor: { vendorId: string; companyId: string }, productId: string, price: number, extra: Record<string, unknown> = {}) =>
  kit.gateway.seed('supplierQuote', { name: 'Quote', vendorId: vendor.vendorId, supplierId: vendor.companyId, productId, pricePerKg: { amountMicros: price * 1_000_000, currencyCode: 'INR' }, quantityKg: 500, leadTimeDays: 10, isCoaOffered: true, isSampleOffered: true, quotedOn: '2027-01-05', bidStatus: 'CURRENT', ...extra }).id;

export const addVerifiedEvidence = async (kit: VendorTestKit, vendorId: string, evidenceType: string, extra: Record<string, unknown> = {}) => {
  const evidence = await kit.must(BUYER, 'add-evidence', { vendorId, evidenceType, issuer: 'Test issuer', referenceNumber: 'T-1', validUntil: '2027-12-31', ...extra });
  await kit.must(QUALITY, 'verify-evidence', { checkedWith: 'Issuer website' }, evidence.recordId);
  return evidence.recordId;
};

export const passSample = (kit: VendorTestKit, vendorId: string, productId: string) => kit.gateway.seed('materialLot', { name: 'Sample', kind: 'SAMPLE', status: 'RELEASED', vendorId, productId }).id;

export const LOW_RISK = { riskSupply: 'LOW', riskSafety: 'LOW', riskRegulatory: 'LOW', riskReplacement: 'LOW' };

export const requestApproval = async (kit: VendorTestKit, vendorId: string, productId: string, extra: Record<string, unknown> = {}) => {
  const approval = await kit.must(BUYER, 'request-approval', { vendorId, productId, category: 'RAW_BOTANICAL', deliverySite: 'Plant 1', purpose: 'Regular supply', maxOrderInr: 500_000, ...extra });
  await kit.must(BUYER, 'rate-risk', LOW_RISK, approval.recordId);
  return approval.recordId;
};

// A grower of raw material with everything the built-in policy asks for.
export const approvedVendor = async (kit: VendorTestKit, name = 'Green Farm', productId = addProduct(kit, 'Bacopa herb'), extra: Record<string, unknown> = {}) => {
  const vendor = await addVendor(kit, name);
  addQuote(kit, vendor, productId, 100);
  passSample(kit, vendor.vendorId, productId);
  await addVerifiedEvidence(kit, vendor.vendorId, 'ORIGIN_DECLARATION');
  const approvalId = await requestApproval(kit, vendor.vendorId, productId, extra);
  await kit.must(BUYER, 'submit-approval', {}, approvalId);
  await kit.must(APPROVER, 'approve-vendor', {}, approvalId);
  return { ...vendor, productId, approvalId };
};
