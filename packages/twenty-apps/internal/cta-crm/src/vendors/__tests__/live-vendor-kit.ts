import { expect } from 'vitest';

import { graphql, postRoute, setApplicationVariable } from 'src/__tests__/twenty-test-client';

export type LiveResult = { ok: boolean; code?: string; message: string; recordId: string; version: number; isRepeat: boolean; data?: Record<string, unknown>; details?: { missing?: { code: string }[] } };

export const BUYER = 'jony.ive@apple.dev';
export const APPROVER = 'tim@apple.dev';
export const QUALITY = 'phil.schiler@apple.dev';
export const FINANCE = 'jane.austen@apple.dev';

export const daysFromNow = (days: number) => new Date(Date.now() + days * 86_400_000 + 330 * 60_000).toISOString().slice(0, 10);

export const act = (email: string, action: string, input: Record<string, unknown> = {}, recordId?: string, extra: Record<string, unknown> = {}) =>
  postRoute<LiveResult>('/vendors/action', { action, input, ...(recordId === undefined ? {} : { recordId }), ...extra }, email);

export const must = async (...args: Parameters<typeof act>) => {
  const result = await act(...args);
  expect(result, `${args[1]}: ${result.message}`).toMatchObject({ ok: true });
  return result;
};

export const create = async (objectName: string, data: Record<string, unknown>) => {
  const capital = `${objectName[0]?.toUpperCase()}${objectName.slice(1)}`;
  return (await graphql<Record<string, { id: string }>>(`mutation ($data: ${capital}CreateInput!) { create${capital}(data: $data) { id } }`, { data }))[`create${capital}`]!.id;
};

export const configureVendorTeam = async () => {
  await setApplicationVariable('CTA_VENDOR_TEAM', JSON.stringify({ approver: [APPROVER], quality: [QUALITY], finance: [FINANCE, APPROVER], buyer: [BUYER] }));
  await setApplicationVariable('CTA_FX_RATES_TO_INR', '{"USD": 84}');
  await setApplicationVariable('CTA_VENDOR_SETTINGS', JSON.stringify({ buyingEntity: 'CTA', deliverySites: ['Plant 1'], fxRatesAsOf: '2026-12-24' }));
};

// A foreign planter, so the test needs no real Indian tax number.
export const approveLiveVendor = async (name: string, sharedProductId?: string) => {
  const companyId = await create('company', { name, partyType: 'SUPPLIER' });
  const productId = sharedProductId ?? (await create('product', { name: `Herb of ${name}`, botanical: 'Bacopa monnieri' }));
  const vendorId = (await must(BUYER, 'create-vendor', { companyId, vendorType: 'PLANTER', legalName: name, countryCode: 'LK' })).recordId;
  await must(BUYER, 'check-identity', { outcome: 'VERIFIED', source: 'Company register' }, vendorId);
  await create('supplierQuote', { name: `Quote ${name}`, vendorId, supplierId: companyId, productId, quotedOn: daysFromNow(0), pricePerKg: { amountMicros: 100_000_000, currencyCode: 'INR' }, quantityKg: 100, leadTimeDays: 7, isCoaOffered: true, isSampleOffered: true, bidStatus: 'CURRENT' });
  await create('materialLot', { name: `Sample ${name}`, createKey: `sample-${name}`, number: `T-${name}`, kind: 'SAMPLE', status: 'RELEASED', vendorId, productId });
  const evidenceId = (await must(BUYER, 'add-evidence', { vendorId, evidenceType: 'ORIGIN_DECLARATION', issuer: 'Test office', referenceNumber: name, validUntil: daysFromNow(200) })).recordId;
  await must(QUALITY, 'verify-evidence', { checkedWith: 'Test office' }, evidenceId);
  const approvalId = (await must(BUYER, 'request-approval', { vendorId, productId, category: 'RAW_BOTANICAL', deliverySite: 'Plant 1', purpose: 'Test', maxOrderInr: 100_000 })).recordId;
  await must(BUYER, 'rate-risk', { riskSupply: 'LOW', riskSafety: 'LOW', riskRegulatory: 'LOW', riskReplacement: 'LOW' }, approvalId);
  await must(BUYER, 'submit-approval', {}, approvalId);
  await must(APPROVER, 'approve-vendor', {}, approvalId);
  return { companyId, productId, vendorId, approvalId };
};

export const approveLiveSpec = async (productId: string) => {
  const spec = (await must(BUYER, 'draft-spec', { productId })).recordId;
  await must(BUYER, 'set-limit', { label: 'Lead', maximum: 3, unit: 'ppm' }, spec);
  await must(QUALITY, 'approve-spec', {}, spec);
};

export const releaseLiveLot = async (purchaseOrderId: string, supplierLot: string, receivedKg: number, acceptedKg: number) => {
  const lot = (await must(BUYER, 'receive-goods', { purchaseOrderId, supplierLot, receivedKg, receivedOn: daysFromNow(0) })).recordId;
  await must(QUALITY, 'record-test', { test: 'Lead', value: '<0.5', lab: 'Test lab' }, lot);
  await must(QUALITY, 'release-lot', { acceptedKg }, lot);
  return lot;
};
