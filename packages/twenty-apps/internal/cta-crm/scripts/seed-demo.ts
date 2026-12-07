// Loads synthetic demo data into a LOCAL Twenty (B9 "open and verify"). Fake companies and people
// only (example.com addresses); never CTA sheets, never SA Rawther Spices. Safe to re-run.
import { graphql, setApplicationVariable } from 'src/__tests__/twenty-test-client';

const apiUrl = process.env.TWENTY_API_URL ?? '';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(apiUrl)) {
  console.error(`Refusing to load demo data into ${apiUrl || '(unset)'}: only a local Twenty (http://localhost:…) is allowed.`);
  process.exit(1);
}

const capitalize = (value: string) => `${value[0]?.toUpperCase()}${value.slice(1)}`;
const pluralOf: Record<string, string> = { company: 'companies', person: 'people', product: 'products', enquiry: 'enquiries', supplierQuote: 'supplierQuotes', quotation: 'quotations', serviceCase: 'serviceCases', sequence: 'sequences', orderRequest: 'orderRequests' };

const findByName = async (objectName: string, name: string, field = 'name') => {
  const filter = field === 'name.firstName' ? { name: { firstName: { eq: name } } } : { [field]: { eq: name } };
  const data = await graphql<Record<string, { edges: { node: { id: string } }[] }>>(
    `query ($filter: ${capitalize(objectName)}FilterInput) { ${pluralOf[objectName]}(filter: $filter, first: 1) { edges { node { id } } } }`,
    { filter },
  );
  return data[pluralOf[objectName] as string]?.edges[0]?.node.id;
};

const ensure = async (objectName: string, name: string, data: Record<string, unknown>, field = 'name') => {
  const existing = await findByName(objectName, name, field);
  if (existing !== undefined) return existing;
  const created = await graphql<Record<string, { id: string }>>(
    `mutation ($data: ${capitalize(objectName)}CreateInput!) { create${capitalize(objectName)}(data: $data) { id } }`,
    { data },
  );
  console.log(`  + ${objectName}: ${name}`);
  return (created[`create${capitalize(objectName)}`] as { id: string }).id;
};

const inr = (rupees: number) => ({ amountMicros: rupees * 1_000_000, currencyCode: 'INR' });
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

const main = async () => {
  console.log('Setting app variables for the local engine (live switches stay off)…');
  for (const [key, value] of Object.entries({
    CTA_INTERNAL_API_URL: process.env.CTA_DEMO_INTERNAL_API_URL ?? 'http://cta-ingress:3010',
    CTA_INTERNAL_API_TOKEN: process.env.CTA_INTERNAL_API_TOKEN ?? '',
    CTA_INTERNAL_WORKSPACE_ID: process.env.CTA_DEMO_WORKSPACE_ID ?? '20202020-1c25-4d02-bf25-6aeccf7ea419',
    CTA_QUOTE_APPROVAL_THRESHOLD_INR: '500000',
    CTA_FX_RATES_TO_INR: '{"USD": 84, "EUR": 91}',
  })) {
    if (value) await setApplicationVariable(key, value);
  }

  console.log('Loading synthetic demo records…');
  const sami = await ensure('company', 'Sami Labs (demo)', { name: 'Sami Labs (demo)', partyType: 'BUYER', tier: 'A', partySource: 'OTHER' });
  const hamburg = await ensure('company', 'Hamburg Botanicals (demo)', { name: 'Hamburg Botanicals (demo)', partyType: 'BUYER', tier: 'B', partySource: 'OTHER' });
  const kerala = await ensure('company', 'Kerala Herbals (demo)', { name: 'Kerala Herbals (demo)', partyType: 'SUPPLIER', partySource: 'OTHER' });
  const vedic = await ensure('company', 'Vedic Extracts (demo)', { name: 'Vedic Extracts (demo)', partyType: 'SUPPLIER', partySource: 'OTHER' });

  const ravi = await ensure('person', 'Ravi', { name: { firstName: 'Ravi', lastName: 'Kumar (demo)' }, emails: { primaryEmail: 'ravi@samilabs.example.com' }, companyId: sami }, 'name.firstName');
  await ensure('person', 'Lena', { name: { firstName: 'Lena', lastName: 'Fischer (demo)' }, emails: { primaryEmail: 'lena@hamburg.example.com' }, companyId: hamburg }, 'name.firstName');

  const ashwagandha = await ensure('product', 'Ashwagandha extract 5%', { name: 'Ashwagandha extract 5%', botanical: 'Withania somnifera', extractSpec: '5% withanolides', form: 'EXTRACT_POWDER', stocked: true, standardMoqKg: 25 });
  const bacopa = await ensure('product', 'Bacopa extract 20%', { name: 'Bacopa extract 20%', botanical: 'Bacopa monnieri', extractSpec: '20% bacosides', form: 'EXTRACT_POWDER', stocked: false, standardMoqKg: 25 });

  await ensure('supplierQuote', 'Kerala Herbals — Bacopa 20%', { name: 'Kerala Herbals — Bacopa 20%', pricePerKg: inr(3100), quantityKg: 500, location: 'Kochi', quotedOn: daysAgo(5).slice(0, 10), sourceReference: 'demo:kerala:bacopa', supplierId: kerala, productId: bacopa });
  await ensure('supplierQuote', 'Vedic Extracts — Ashwagandha 5%', { name: 'Vedic Extracts — Ashwagandha 5%', pricePerKg: inr(2450), quantityKg: 1000, location: 'Bangalore', quotedOn: daysAgo(3).slice(0, 10), sourceReference: 'demo:vedic:ashwagandha', supplierId: vedic, productId: ashwagandha });
  await ensure('supplierQuote', 'Kerala Herbals — Ashwagandha 5%', { name: 'Kerala Herbals — Ashwagandha 5%', pricePerKg: inr(2590), quantityKg: 500, location: 'Kochi', quotedOn: daysAgo(10).slice(0, 10), sourceReference: 'demo:kerala:ashwagandha', supplierId: kerala, productId: ashwagandha });

  const enquiry = await ensure('enquiry', 'Sami Labs (demo) — Ashwagandha 5%', { name: 'Sami Labs (demo) — Ashwagandha 5%', status: 'NEW', stageVersion: 1, source: 'EMAIL', buyerId: sami, contactId: ravi, productId: ashwagandha, quantity: 500, quantityUnit: 'KG', quantityKg: 500, destination: 'Hamburg', receivedAt: daysAgo(0) });
  await ensure('enquiry', 'Hamburg Botanicals (demo) — Bacopa 20%', { name: 'Hamburg Botanicals (demo) — Bacopa 20%', status: 'QUALIFIED', stageVersion: 2, source: 'WEBSITE', buyerId: hamburg, productId: bacopa, quantity: 1, quantityUnit: 'MT', quantityKg: 1000, destination: 'Rotterdam', receivedAt: daysAgo(4) });

  await ensure('quotation', 'Q-DEMO-1 Hamburg Botanicals', { name: 'Q-DEMO-1 Hamburg Botanicals', status: 'SENT', stageVersion: 3, revision: 1, pricePerKg: { amountMicros: 42_000_000, currencyCode: 'USD' }, quantityKg: 1000, incoterm: 'CIF', incotermPlace: 'Rotterdam', validUntil: daysAgo(-10).slice(0, 10), paymentTerms: 'LC at sight', sentAt: daysAgo(6), followUpScore: 0.82, followUpReason: 'Sent 6 days ago, tier B, USD 42,000' });
  await ensure('quotation', 'Q-DEMO-2 Sami Labs', { name: 'Q-DEMO-2 Sami Labs', status: 'DRAFT', stageVersion: 1, revision: 1, pricePerKg: inr(2820), quantityKg: 500, incoterm: 'FOB', validUntil: daysAgo(-15).slice(0, 10), paymentTerms: '30% advance', enquiryId: enquiry, draftBasis: 'Median of 2 supplier quotes + 15% margin (demo)' });

  await ensure('serviceCase', 'COA missing for lot 42 (demo)', { name: 'COA missing for lot 42 (demo)', caseKey: 'demo:case:1', status: 'OPEN', stageVersion: 2, priority: 'HIGH', category: 'DOCUMENTATION', queue: 'SERVICE', assignedTo: 'demo', companyId: sami, personId: ravi, firstResponseDueAt: daysAgo(2), resolutionDueAt: daysAgo(1), slaBreach: 'NONE', slaPausedMinutes: 0, reopenCount: 0, slaPolicyVersion: 'sla-2026-12-07' });

  await ensure('sequence', 'Price list follow-up (demo)', { name: 'Price list follow-up (demo)', sequenceKey: 'price-list-demo', version: 1, versionKey: 'price-list-demo@1', status: 'DRAFT', steps: [
    { id: 'intro', type: 'email', subject: 'Botanical extracts for {{companyName}}', body: 'Dear {{firstName}}, please find our current price list.', purpose: 'marketing' },
    { id: 'pause', type: 'wait', businessDays: 3 },
    { id: 'call', type: 'task', title: 'Call the buyer about the price list' },
  ] });

  console.log('Demo data ready. Open http://localhost:2021, press Ctrl+K and choose "CRM health and demo" or "Talk to CRM".');
};

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
