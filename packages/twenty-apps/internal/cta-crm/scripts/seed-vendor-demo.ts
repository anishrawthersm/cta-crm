// Loads made-up vendors into a LOCAL Twenty by walking through the real steps as its four sample
// users, so the demo obeys the same rules as live use. Safe to re-run: it stops if it was loaded.
import { graphql, postRoute, setApplicationVariable } from 'src/__tests__/twenty-test-client';

const apiUrl = process.env.TWENTY_API_URL ?? '';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(apiUrl)) {
  console.error(`Refusing to load demo data into ${apiUrl || '(unset)'}: only a local Twenty (http://localhost:…) is allowed.`);
  process.exit(1);
}

const BUYER = 'jony.ive@apple.dev';
const APPROVER = 'tim@apple.dev';
const QUALITY = 'phil.schiler@apple.dev';
const FINANCE = 'jane.austen@apple.dev';

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000 + 330 * 60_000).toISOString().slice(0, 10);

const step = async (email: string, action: string, input: Record<string, unknown> = {}, recordId?: string) => {
  const result = await postRoute<{ ok: boolean; message: string; recordId: string }>('/vendors/action', { action, input, ...(recordId === undefined ? {} : { recordId }) }, email);
  if (!result.ok) throw new Error(`${action}: ${result.message}`);
  console.log(`  ${result.message}`);
  return result.recordId;
};

const create = async (objectName: string, data: Record<string, unknown>) => {
  const type = `${objectName[0]?.toUpperCase()}${objectName.slice(1)}`;
  return (await graphql<Record<string, { id: string }>>(`mutation ($data: ${type}CreateInput!) { create${type}(data: $data) { id } }`, { data }))[`create${type}`]!.id;
};

const addVendor = async (name: string, vendorType: string, productId: string, pricePerKg: number, details: Record<string, unknown> = {}) => {
  const companyId = await create('company', { name, partyType: 'SUPPLIER', partySource: 'OTHER' });
  const vendorId = await step(BUYER, 'create-vendor', { companyId, vendorType, legalName: name.replace(' (demo)', ''), countryCode: 'LK', enterpriseClass: 'SMALL', enterpriseActivity: 'MANUFACTURING', ...details });
  await step(BUYER, 'check-identity', { outcome: 'VERIFIED', source: 'Company register (demo)' }, vendorId);
  await create('supplierQuote', { name: `First quote, ${name}`, vendorId, supplierId: companyId, productId, quotedOn: inDays(-10), pricePerKg: { amountMicros: pricePerKg * 1_000_000, currencyCode: 'INR' }, quantityKg: 500, leadTimeDays: 12, isCoaOffered: true, isSampleOffered: true, bidStatus: 'CURRENT' });
  const sample = await step(BUYER, 'receive-sample', { vendorId, productId, supplierLot: 'S-1', receivedKg: 1, receivedOn: inDays(-6) });
  await step(QUALITY, 'record-test', { test: 'Lead', value: '<0.5', lab: 'Demo laboratory' }, sample);
  await step(QUALITY, 'record-test', { test: 'Total bacosides', value: '21', lab: 'Demo laboratory' }, sample);
  await step(QUALITY, 'release-lot', {}, sample);
  const evidence = await step(BUYER, 'add-evidence', { vendorId, evidenceType: 'ORIGIN_DECLARATION', issuer: 'Demo farm office', referenceNumber: `D-${companyId.slice(0, 4)}`, validUntil: inDays(300) });
  await step(QUALITY, 'verify-evidence', { checkedWith: 'Demo farm office' }, evidence);
  return vendorId;
};

const requestApproval = async (vendorId: string, productId: string) => {
  const approval = await step(BUYER, 'request-approval', { vendorId, productId, category: 'RAW_BOTANICAL', deliverySite: 'Plant 1', purpose: 'Regular supply', maxOrderInr: 500_000, capacityKgPerMonth: 2000 });
  await step(BUYER, 'rate-risk', { riskSupply: 'MEDIUM', riskSafety: 'LOW', riskRegulatory: 'LOW', riskReplacement: 'LOW' }, approval);
  await step(BUYER, 'submit-approval', {}, approval);
  return approval;
};

const main = async () => {
  const { products } = await graphql<{ products: { edges: { node: { id: string } }[] } }>('query { products(filter: { name: { eq: "Brahmi herb (demo)" } }) { edges { node { id } } } }');
  if (products.edges.length > 0) {
    console.log('The vendor demo is already loaded.');
    return;
  }
  await setApplicationVariable('CTA_VENDOR_TEAM', JSON.stringify({ approver: [APPROVER], quality: [QUALITY], finance: [FINANCE, APPROVER], buyer: [BUYER] }));
  await setApplicationVariable('CTA_VENDOR_SETTINGS', JSON.stringify({ buyingEntity: 'CTA', deliverySites: ['Plant 1', 'Plant 2'], fxRatesAsOf: inDays(0) }));
  await setApplicationVariable('CTA_FX_RATES_TO_INR', '{"USD": 84, "EUR": 91}');

  const productId = await create('product', { name: 'Brahmi herb (demo)', botanical: 'Bacopa monnieri', stocked: true });
  const spec = await step(BUYER, 'draft-spec', { productId, market: 'EU' });
  await step(BUYER, 'set-limit', { label: 'Lead', maximum: 3, unit: 'ppm', method: 'ICP-MS' }, spec);
  await step(BUYER, 'set-limit', { label: 'Total bacosides', minimum: 20, unit: '%', method: 'HPLC' }, spec);
  await step(QUALITY, 'approve-spec', {}, spec);

  const green = await addVendor('Green Valley Farms (demo)', 'PLANTER', productId, 210);
  const hill = await addVendor('Hill Herb Growers (demo)', 'GROWER', productId, 225);
  const lake = await addVendor('Lakeside Botanicals (demo)', 'GROWER', productId, 198);
  for (const vendorId of [green, hill]) await step(APPROVER, 'approve-vendor', {}, await requestApproval(vendorId, productId));
  await requestApproval(lake, productId);

  const request = await step(BUYER, 'start-price-request', { productId, category: 'RAW_BOTANICAL', quantityKg: 500, deliverySite: 'Plant 1', neededBy: inDays(30) });
  await step(BUYER, 'ask-vendor', { vendorId: green }, request);
  await step(BUYER, 'ask-vendor', { vendorId: hill }, request);
  await step(BUYER, 'open-price-request', { closesOn: inDays(5) }, request);
  await step(BUYER, 'record-bid', { vendorId: green, pricePerKg: 205, currency: 'INR', priceBasis: 'DELIVERED', leadTimeDays: 10, paymentDays: 30 }, request);
  await step(BUYER, 'record-bid', { vendorId: hill, pricePerKg: 2.4, currency: 'USD', priceBasis: 'EX_WORKS', freightTotal: 60, leadTimeDays: 14, paymentDays: 45 }, request);
  await step(QUALITY, 'score-vendor-quality', { vendorId: green, score: 85, reason: 'Two clean samples' }, request);
  await step(QUALITY, 'score-vendor-quality', { vendorId: hill, score: 75, reason: 'One clean sample' }, request);
  await step(BUYER, 'close-price-request', {}, request);

  const { supplierQuotes } = await graphql<{ supplierQuotes: { edges: { node: { id: string } }[] } }>('query ($request: UUID!, $vendor: UUID!) { supplierQuotes(filter: { priceRequestId: { eq: $request }, vendorId: { eq: $vendor } }) { edges { node { id } } } }', { request, vendor: green });
  const award = await step(BUYER, 'propose-award', { priceRequestId: request, supplierQuoteId: supplierQuotes.edges[0]!.node.id, quantityKg: 300, justification: 'Best total, and the second vendor stays for the rest' });
  await step(APPROVER, 'approve-award', {}, award);
  const order = await step(BUYER, 'raise-order', { vendorAwardId: award, deliverBy: inDays(12), paymentDays: 60 });
  await step(APPROVER, 'approve-order', {}, order);
  await step(BUYER, 'record-order-sent', { sentVia: 'email' }, order);

  const lot = await step(BUYER, 'receive-goods', { purchaseOrderId: order, supplierLot: 'GV-101', receivedKg: 200, receivedOn: inDays(0), originPlace: 'Demo valley', originType: 'CULTIVATED' });
  await step(QUALITY, 'record-test', { test: 'Lead', value: '1.1', lab: 'Demo laboratory' }, lot);
  await step(QUALITY, 'record-test', { test: 'Total bacosides', value: '22.4', lab: 'Demo laboratory' }, lot);
  await step(QUALITY, 'release-lot', { acceptedKg: 180, note: '20 kg wet at the bottom of the bags' }, lot);
  await step(BUYER, 'use-lot', { batch: 'BX-7', quantityKg: 50, customer: 'Sample Buyer (demo)', dispatch: 'INV-77' }, lot);
  await step(BUYER, 'receive-goods', { purchaseOrderId: order, supplierLot: 'GV-102', receivedKg: 60, receivedOn: inDays(0) });

  await step(BUYER, 'record-bill', { purchaseOrderId: order, kind: 'INVOICE', invoiceNumber: 'GV/27/0012', billDate: inDays(0), quantityKg: 200, pricePerKg: 205, taxAmount: 2050 });
  await step(BUYER, 'request-payee-change', { vendorId: green, newReference: 'Demo Bank ending 4321', requestSource: 'Email of this week', contactInRequest: 'new-accounts@example.com' });
  await step(BUYER, 'open-issue', { vendorId: hill, severity: 'MINOR', category: 'DELIVERY', description: 'Papers came two days after the goods', ownerName: 'Demo buyer', dueOn: inDays(-1) });
  await step(BUYER, 'start-agreement', { vendorId: green, subject: 'Yearly supply', startsOn: inDays(-265), endsOn: inDays(100), noticeDays: 90, renewalType: 'AUTOMATIC', paymentDays: 45, ceilingInr: 2_000_000, ownerName: 'Demo approver' }).then((agreement) => step(APPROVER, 'record-signing', { signedOn: inDays(-265), signedReference: 'Demo folder' }, agreement));

  console.log('Vendor demo ready. Open http://localhost:2021 and choose "Vendor desk" in the menu.');
};

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
