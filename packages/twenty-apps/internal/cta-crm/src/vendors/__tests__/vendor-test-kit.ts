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

export const issuedOrder = async (kit: VendorTestKit, quantityKg = 100) => {
  const vendor = await approvedVendor(kit);
  const order = (await kit.must(BUYER, 'raise-order', { vendorApprovalId: vendor.approvalId, quantityKg, pricePerKg: 100, reason: 'Repeat of the last order', deliverBy: '2027-02-01', paymentDays: 30 })).recordId;
  await kit.must(APPROVER, 'approve-order', {}, order);
  await kit.must(BUYER, 'record-order-sent', { sentVia: 'email' }, order);
  return { ...vendor, order };
};

export const approvedSpec = async (kit: VendorTestKit, productId: string) => {
  const spec = (await kit.must(BUYER, 'draft-spec', { productId })).recordId;
  await kit.must(BUYER, 'set-limit', { label: 'Lead', maximum: 3, unit: 'ppm' }, spec);
  await kit.must(BUYER, 'set-limit', { label: 'Salmonella', expected: 'Absent in 25 g' }, spec);
  await kit.must(BUYER, 'set-limit', { label: 'Colour', expected: 'Green', isOptional: true }, spec);
  await kit.must(QUALITY, 'approve-spec', {}, spec);
  return spec;
};

export const receive = (kit: VendorTestKit, order: string, supplierLot: string, receivedKg: number) => kit.act(BUYER, 'receive-goods', { purchaseOrderId: order, supplierLot, receivedKg, receivedOn: '2027-01-10' });
export const passTests = async (kit: VendorTestKit, lot: string) => {
  await kit.must(QUALITY, 'record-test', { test: 'Lead', value: '<0.5', lab: 'Test lab' }, lot);
  await kit.must(QUALITY, 'record-test', { test: 'Salmonella', value: 'absent in 25 g', lab: 'Test lab' }, lot);
};

// Goods of one lot received, tested and released against an order.
export const releasedLot = async (kit: VendorTestKit, order: string, supplierLot: string, receivedKg: number, acceptedKg = receivedKg) => {
  const lot = await receive(kit, order, supplierLot, receivedKg);
  if (!lot.ok) throw new Error(lot.message);
  await passTests(kit, lot.recordId);
  await kit.must(QUALITY, 'release-lot', { acceptedKg }, lot.recordId);
  return lot.recordId;
};

export const verifiedPayee = async (kit: VendorTestKit, vendorId: string) => {
  const change = (await kit.must(BUYER, 'request-payee-change', { vendorId, newReference: 'Test Bank ending 4321', requestSource: 'First set-up', contactInRequest: 'new@example.com' })).recordId;
  await kit.must(FINANCE, 'confirm-payee', { trustedContact: '+91 90000 00001', knownFrom: 'Signed agreement', verificationNote: 'Owner confirmed' }, change);
  await kit.must(FINANCE, 'approve-payee', {}, change);
  await kit.must(SECOND_FINANCE, 'approve-payee', {}, change);
  return change;
};
