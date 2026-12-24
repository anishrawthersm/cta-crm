import { beforeAll, describe, expect, it } from 'vitest';

import { graphql, postRoute, setApplicationVariable, uniqueSuffix } from 'src/__tests__/twenty-test-client';
import { VENDOR_GRAPHQL_OBJECTS, VENDOR_OBJECT_NAMES } from 'src/vendors/schema/vendor-schema';

type ActionResult = { ok: boolean; code?: string; message: string; recordId: string; version: number; isRepeat: boolean; details?: { missing?: { code: string }[] } };

const BUYER = 'jony.ive@apple.dev';
const APPROVER = 'tim@apple.dev';
const QUALITY = 'phil.schiler@apple.dev';

const act = (email: string, action: string, input: Record<string, unknown>, recordId?: string, extra: Record<string, unknown> = {}) =>
  postRoute<ActionResult>('/vendors/action', { action, input, ...(recordId === undefined ? {} : { recordId }), ...extra }, email);

const must = async (...args: Parameters<typeof act>) => {
  const result = await act(...args);
  expect(result, `${args[1]}: ${result.message}`).toMatchObject({ ok: true });
  return result;
};

const create = async (objectName: string, data: Record<string, unknown>) => {
  const capital = `${objectName[0]?.toUpperCase()}${objectName.slice(1)}`;
  return (await graphql<Record<string, { id: string }>>(`mutation ($data: ${capital}CreateInput!) { create${capital}(data: $data) { id } }`, { data }))[`create${capital}`]!.id;
};

describe('vendor approvals on a live Twenty', () => {
  beforeAll(async () => {
    await setApplicationVariable('CTA_VENDOR_TEAM', JSON.stringify({ approver: [APPROVER], quality: [QUALITY], finance: [APPROVER, QUALITY], buyer: [BUYER] }));
    await setApplicationVariable('CTA_FX_RATES_TO_INR', '{"USD": 84}');
    await setApplicationVariable('CTA_VENDOR_SETTINGS', JSON.stringify({ buyingEntity: 'CTA', deliverySites: ['Plant 1'], fxRatesAsOf: '2026-12-24' }));
  });

  it('reads every vendor record type with the selections the app uses', async () => {
    for (const objectName of VENDOR_OBJECT_NAMES) {
      const { plural, selection } = VENDOR_GRAPHQL_OBJECTS[objectName];
      const data = await graphql<Record<string, { edges: unknown[] }>>(`query { ${plural}(first: 1) { edges { node { ${selection} } } } }`);
      expect(Array.isArray(data[plural]?.edges)).toBe(true);
    }
  });

  it('refuses, corrects, approves once and keeps the history', async () => {
    const suffix = uniqueSuffix();
    const today = new Date().toISOString().slice(0, 10);
    const inThreeMonths = new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10);
    const companyId = await create('company', { name: `Test Farm ${suffix}`, partyType: 'SUPPLIER' });
    const productId = await create('product', { name: `Bacopa herb ${suffix}`, botanical: 'Bacopa monnieri' });

    const vendor = await must(BUYER, 'create-vendor', { companyId, vendorType: 'PLANTER', legalName: `Test Farm ${suffix}`, countryCode: 'LK' });
    expect(await act(BUYER, 'create-vendor', { companyId, vendorType: 'PLANTER', legalName: `Test Farm ${suffix}`, countryCode: 'LK' })).toMatchObject({ ok: true, isRepeat: true, recordId: vendor.recordId });
    await must(BUYER, 'check-identity', { outcome: 'VERIFIED', source: 'Company register' }, vendor.recordId);
    await create('supplierQuote', { name: `Quote ${suffix}`, vendorId: vendor.recordId, supplierId: companyId, productId, quotedOn: today, pricePerKg: { amountMicros: 100_000_000, currencyCode: 'INR' }, quantityKg: 100, leadTimeDays: 7, isCoaOffered: true, isSampleOffered: true, bidStatus: 'CURRENT' });
    await create('materialLot', { name: `Sample ${suffix}`, createKey: `sample-${suffix}`, number: `T-${suffix}`, kind: 'SAMPLE', status: 'RELEASED', vendorId: vendor.recordId, productId });

    const approval = await must(BUYER, 'request-approval', { vendorId: vendor.recordId, productId, category: 'RAW_BOTANICAL', deliverySite: 'Plant 1', purpose: 'Test', maxOrderInr: 100_000 });
    await must(BUYER, 'rate-risk', { riskSupply: 'LOW', riskSafety: 'LOW', riskRegulatory: 'LOW', riskReplacement: 'LOW' }, approval.recordId);
    await must(BUYER, 'submit-approval', {}, approval.recordId);

    expect(await act(BUYER, 'approve-vendor', {}, approval.recordId)).toMatchObject({ ok: false, code: 'NOT_PERMITTED' });
    expect(await act(APPROVER, 'approve-vendor', {}, approval.recordId)).toMatchObject({ ok: false, details: { missing: [{ code: 'ORIGIN' }] } });

    const evidence = await must(BUYER, 'add-evidence', { vendorId: vendor.recordId, evidenceType: 'ORIGIN_DECLARATION', issuer: 'Test office', referenceNumber: suffix, validUntil: inThreeMonths });
    await must(QUALITY, 'verify-evidence', { checkedWith: 'Test office' }, evidence.recordId);

    const approve = () => act(APPROVER, 'approve-vendor', {}, approval.recordId, { requestKey: `approve-${suffix}` });
    const answers = await Promise.all([approve(), approve()]);
    const settled = [...answers, await approve()];
    expect(settled.filter((answer) => answer.ok && !answer.isRepeat)).toHaveLength(1);
    expect(settled[2]).toMatchObject({ ok: true, isRepeat: true });

    const { vendorDecisions } = await graphql<{ vendorDecisions: { edges: { node: { action: string; toStatus: string } }[] } }>(
      'query ($id: String!) { vendorDecisions(filter: { subjectId: { eq: $id } }) { edges { node { action toStatus } } } }',
      { id: approval.recordId },
    );
    expect(vendorDecisions.edges.map((edge) => edge.node).filter((node) => node.action === 'approve-vendor')).toEqual([{ action: 'approve-vendor', toStatus: 'ACTIVE' }]);
  });
});
