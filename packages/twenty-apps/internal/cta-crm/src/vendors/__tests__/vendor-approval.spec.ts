import { describe, expect, it } from 'vitest';

import { loadApprovalFacts, purchaseRefusals } from 'src/vendors/domain/evaluate-approval';
import { gstinCheckDigit, gstinProblem } from 'src/vendors/domain/vendor-identity';
import { DEFAULT_POLICY_RULES, policyProblems } from 'src/vendors/domain/vendor-policy';
import { rateRisk } from 'src/vendors/domain/vendor-risk';

import { issuedOrder, addProduct, addQuote, addVendor, addVerifiedEvidence, AGENT, approvedVendor, APPROVER, BUYER, createKit, passSample, QUALITY, requestApproval, VALID_GSTIN, type VendorTestKit } from './vendor-test-kit';

const refusalsFor = async (kit: VendorTestKit, approvalId: string, change: Record<string, unknown> = {}) => {
  const approval = (await kit.gateway.findRecord('vendorApproval', approvalId))!;
  const facts = (await loadApprovalFacts(kit.gateway, approval, kit.settings.now, { useApprovedPolicy: true }))!;
  const scope = { vendorId: String(approval.vendorId), productId: String(approval.productId), deliverySite: 'Plant 1', valueInr: 50_000, ...change };
  return purchaseRefusals(facts, scope, new Date(kit.settings.now.getTime() + 330 * 60_000).toISOString().slice(0, 10));
};

describe('vendor identity', () => {
  it('SUP-01: checks the GSTIN digit and the PAN inside it', () => {
    expect(gstinCheckDigit('27AAPFU0939F1Z')).toBe('V');
    expect(gstinProblem(VALID_GSTIN)).toBeUndefined();
    expect(gstinProblem('29AAGCB7383J1Z5')).toContain('typing mistake');
  });

  it('SUP-01: refuses a PAN that differs from the GSTIN', async () => {
    const kit = createKit();
    const company = kit.gateway.seed('company', { name: 'Sample Herbs' });
    expect(await kit.act(BUYER, 'create-vendor', { companyId: company.id, vendorType: 'RAW_TRADER', gstin: VALID_GSTIN, panNumber: 'AAPFU0939F' })).toMatchObject({ ok: false, message: expect.stringContaining('PAN does not match') });
  });

  it('SUP-02: stops a second vendor with the same number and only warns about a similar name', async () => {
    const kit = createKit();
    await addVendor(kit, 'Sample Herbs', { gstin: VALID_GSTIN, panNumber: 'AAGCB7383J' });
    const second = kit.gateway.seed('company', { name: 'Another Firm' });
    expect(await kit.act(BUYER, 'create-vendor', { companyId: second.id, vendorType: 'GROWER', gstin: VALID_GSTIN })).toMatchObject({ ok: false, message: expect.stringContaining('Same GSTIN') });
    const similar = kit.gateway.seed('company', { name: 'SAMPLE HERBS Pvt. Ltd.' });
    expect(await kit.act(BUYER, 'create-vendor', { companyId: similar.id, vendorType: 'GROWER' })).toMatchObject({ ok: true, data: { possibleDuplicates: [{ strength: 'POSSIBLE' }] } });
  });

  it('SUP-01: undoes the check when a checked detail changes, by an action or by hand', async () => {
    const kit = createKit();
    const { vendorId, approvalId } = await approvedVendor(kit);
    expect(await refusalsFor(kit, approvalId)).toEqual([]);
    await kit.gateway.updateRecord('vendor', vendorId, { legalName: 'Someone Else' });
    expect((await refusalsFor(kit, approvalId)).join()).toContain('changed after they were checked');
  });

  it('SUP-05: refuses an outside number that belongs to another vendor', async () => {
    const kit = createKit();
    const first = await addVendor(kit, 'First Farm');
    const second = await addVendor(kit, 'Second Farmers');
    await kit.must(BUYER, 'link-external-number', { system: 'Tally', value: 'V-10' }, first.vendorId);
    expect(await kit.act(BUYER, 'link-external-number', { system: 'tally', value: 'v-10' }, second.vendorId)).toMatchObject({ ok: false, message: expect.stringContaining('already belongs to First Farm') });
  });

  it('never records anything about the excluded party', async () => {
    const kit = createKit();
    const company = kit.gateway.seed('company', { name: 'Neutral' });
    expect(await kit.act(BUYER, 'create-vendor', { companyId: company.id, vendorType: 'GROWER', legalName: 'SA Rawther Spices P Ltd' })).toMatchObject({ ok: false, code: 'ESCALATION_REQUIRED' });
    expect(kit.gateway.all('vendor')).toHaveLength(0);
  });
});

describe('risk', () => {
  it('RSK-01: weighs the four answers and never treats an unknown answer as low', () => {
    expect(rateRisk({ riskSupply: 'SEVERE', riskSafety: 'SEVERE', riskRegulatory: 'SEVERE', riskReplacement: 'SEVERE' })).toEqual({ score: 100, tier: 'HIGH' });
    expect(rateRisk({ riskSupply: 'HIGH', riskSafety: 'MEDIUM', riskRegulatory: 'LOW', riskReplacement: 'NONE' })).toEqual({ score: 46.3, tier: 'MEDIUM' });
    expect(rateRisk({ riskSupply: 'NONE', riskSafety: 'NONE', riskRegulatory: 'NONE', riskReplacement: 'UNKNOWN' })).toEqual({ score: null, tier: 'UNRATED' });
  });
});

describe('vendor approval', () => {
  it('EVD-04, POL-04: follows the first ticket of the guide: refuse, correct, approve, repeat, expire, suspend, leave others alone', async () => {
    const kit = createKit();
    const productId = addProduct(kit, 'Bacopa herb');
    const other = await approvedVendor(kit, 'Other Farm', productId);
    const vendor = await addVendor(kit, 'Green Farm');
    addQuote(kit, vendor, productId, 100);
    passSample(kit, vendor.vendorId, productId);
    const approvalId = await requestApproval(kit, vendor.vendorId, productId);
    await kit.must(BUYER, 'submit-approval', {}, approvalId);

    expect(await kit.act(APPROVER, 'approve-vendor', {}, approvalId)).toMatchObject({ ok: false, code: 'MISSING_REQUIRED_FIELDS', details: { missing: [{ code: 'ORIGIN' }] } });

    const evidence = await kit.must(BUYER, 'add-evidence', { vendorId: vendor.vendorId, evidenceType: 'ORIGIN_DECLARATION', issuer: 'Forest office', referenceNumber: '7', validUntil: '2027-03-31' });
    expect(await kit.act(APPROVER, 'approve-vendor', {}, approvalId)).toMatchObject({ ok: false, message: expect.stringContaining('has not been checked yet') });
    await kit.must(QUALITY, 'verify-evidence', { checkedWith: 'Issuer' }, evidence.recordId);

    const first = await kit.act(APPROVER, 'approve-vendor', { validUntil: '2027-12-31' }, approvalId, { requestKey: 'approve-1' });
    const again = await kit.act(APPROVER, 'approve-vendor', { validUntil: '2027-12-31' }, approvalId, { requestKey: 'approve-1' });
    expect(first).toMatchObject({ ok: true, isRepeat: false });
    expect(again).toMatchObject({ ok: true, isRepeat: true, version: first.ok ? first.version : 0 });
    expect(await kit.act(APPROVER, 'approve-vendor', { validUntil: '2027-11-30' }, approvalId, { requestKey: 'approve-1' })).toMatchObject({ ok: false, message: expect.stringContaining('already used for something different') });
    expect(kit.gateway.all('vendorDecision').filter((decision) => decision.action === 'approve-vendor' && decision.subjectId === approvalId)).toHaveLength(1);
    expect(await refusalsFor(kit, approvalId)).toEqual([]);

    kit.settings.now = new Date('2027-03-31T18:29:59Z');
    expect(await refusalsFor(kit, approvalId)).toEqual([]);
    kit.settings.now = new Date('2027-03-31T18:30:00Z');
    expect((await refusalsFor(kit, approvalId)).join()).toContain('expired on 2027-03-31');

    await kit.must(BUYER, 'suspend-approval', { reason: 'Late papers' }, approvalId);
    await addVerifiedEvidence(kit, vendor.vendorId, 'ORIGIN_DECLARATION');
    expect((await refusalsFor(kit, approvalId)).join()).toContain('suspended');
    expect(await refusalsFor(kit, other.approvalId)).toEqual([]);
  });

  it('EXT-01, EXT-04, EXT-06: leaves one approval step by step, with orders finished first, and closes it for good', async () => {
    const kit = createKit();
    const { order, approvalId, vendorId } = await issuedOrder(kit);
    const other = await approvedVendor(kit, 'Other Farm');
    await kit.must(BUYER, 'start-exit', { reason: 'Quality', lastDay: '2027-02-28', replacement: 'Other Farm' }, approvalId);
    const settle = (step: string, outcome: string) => kit.act(BUYER, 'settle-exit-step', { step, outcome, proof: 'Seen on file' }, approvalId);

    expect((await refusalsFor(kit, approvalId)).join()).toContain('suspended');
    expect(await refusalsFor(kit, other.approvalId)).toEqual([]);
    expect(await settle('OPEN_ORDERS', 'DONE')).toMatchObject({ ok: false, message: expect.stringContaining('Still open') });
    await kit.must(BUYER, 'cancel-order', { reason: 'Leaving' }, order);
    for (const step of ['OPEN_ORDERS', 'BILLS_AND_CREDITS', 'DOCUMENTS', 'ACCESS', 'REPLACEMENT']) expect(await settle(step, 'DONE')).toMatchObject({ ok: true });
    expect(await kit.act(APPROVER, 'close-approval', { reason: 'Finished' }, approvalId)).toMatchObject({ ok: false, message: expect.stringContaining('Rejected stock') });
    expect(await settle('STOCK_AND_SAMPLES', 'NOT_NEEDED')).toMatchObject({ ok: true });
    await kit.must(APPROVER, 'close-approval', { reason: 'Finished' }, approvalId);
    expect(await kit.act(BUYER, 'review-again', { reason: 'Back again' }, approvalId)).toMatchObject({ ok: false, code: 'TRANSITION_NOT_ALLOWED' });
    expect(await kit.gateway.findRecord('vendor', vendorId)).toMatchObject({ identityStatus: 'VERIFIED' });
  });

  it('RSK-03: a possible match in an outside check is recorded and decides nothing', async () => {
    const kit = createKit();
    const { approvalId } = await approvedVendor(kit);
    await kit.must(BUYER, 'record-outside-check', { source: 'Court search', searchedFor: 'Green Farm', outcome: 'POSSIBLE_MATCH' }, approvalId);
    expect(await kit.gateway.findRecord('vendorApproval', approvalId)).toMatchObject({ status: 'ACTIVE', manualChecks: [{ source: 'Court search', outcome: 'POSSIBLE_MATCH', by: 'Test Buyer' }] });
  });

  it('ORG-04: the person who asked cannot approve, even as an approver', async () => {
    const kit = createKit();
    const productId = addProduct(kit, 'Bacopa herb');
    const vendor = await addVendor(kit, 'Green Farm');
    const approval = await kit.must(APPROVER, 'request-approval', { vendorId: vendor.vendorId, productId, category: 'RAW_BOTANICAL', deliverySite: 'Plant 1', purpose: 'Supply', maxOrderInr: 1000 });
    await kit.must(BUYER, 'submit-approval', {}, approval.recordId);
    expect(await kit.act(APPROVER, 'approve-vendor', {}, approval.recordId)).toMatchObject({ ok: false, code: 'NOT_PERMITTED' });
  });

  it('ORG-05: buyers and automatic accounts cannot approve, and an empty team approves nothing', async () => {
    const kit = createKit();
    const { approvalId } = await approvedVendor(kit);
    await kit.must(BUYER, 'review-again', { reason: 'Renew' }, approvalId);
    await kit.must(BUYER, 'submit-approval', {}, approvalId);
    expect(await kit.act(BUYER, 'approve-vendor', {}, approvalId)).toMatchObject({ ok: false, code: 'NOT_PERMITTED' });
    expect(await kit.act(AGENT, 'approve-vendor', {}, approvalId)).toMatchObject({ ok: false, message: expect.stringContaining('Only a person') });
  });

  it('SUP-03: an approval for one product, site or amount does not cover another', async () => {
    const kit = createKit();
    const { approvalId } = await approvedVendor(kit);
    expect((await refusalsFor(kit, approvalId, { productId: addProduct(kit, 'Garcinia') })).join()).toContain('another product');
    expect((await refusalsFor(kit, approvalId, { deliverySite: 'Plant 2' })).join()).toContain('not Plant 2');
    expect((await refusalsFor(kit, approvalId, { valueInr: 500_001 })).join()).toContain('above the approved limit');
    expect((await refusalsFor(kit, approvalId, { valueInr: undefined })).join()).toContain('cannot be valued');
  });

  it('POL-03: editing the approved scope by hand stops orders until a fresh review', async () => {
    const kit = createKit();
    const { approvalId } = await approvedVendor(kit);
    await kit.gateway.updateRecord('vendorApproval', approvalId, { maxOrderInr: 9_000_000 });
    expect((await refusalsFor(kit, approvalId)).join()).toContain('edited after approval');
  });

  it('POL-03: a record set to approved by hand is not usable', async () => {
    const kit = createKit();
    const productId = addProduct(kit, 'Bacopa herb');
    const vendor = await addVendor(kit, 'Green Farm');
    const approvalId = await requestApproval(kit, vendor.vendorId, productId);
    await kit.gateway.updateRecord('vendorApproval', approvalId, { status: 'ACTIVE', validFrom: '2027-01-01', validUntil: '2027-12-31' });
    expect(await refusalsFor(kit, approvalId)).not.toEqual([]);
  });

  it('INT-02, EXT-08: a new scope needs its own approval, and a closed one never opens again', async () => {
    const kit = createKit();
    const { vendorId, productId, approvalId } = await approvedVendor(kit);
    const ask = { vendorId, productId, category: 'RAW_BOTANICAL', deliverySite: 'Plant 1', purpose: 'Again', maxOrderInr: 1000 };
    expect(await kit.act(BUYER, 'request-approval', ask)).toMatchObject({ ok: false, message: expect.stringContaining('already covers this') });
    expect(await kit.act(APPROVER, 'close-approval', { reason: 'Done' }, approvalId)).toMatchObject({ ok: false, code: 'TRANSITION_NOT_ALLOWED' });

    await kit.must(BUYER, 'start-exit', { reason: 'Quality', lastDay: '2027-02-01', replacement: 'Other Farm' }, approvalId);
    expect(await kit.act(APPROVER, 'close-approval', { reason: 'Done' }, approvalId)).toMatchObject({ ok: false, message: expect.stringContaining('Settle these first') });
    for (const step of ['OPEN_ORDERS', 'STOCK_AND_SAMPLES', 'BILLS_AND_CREDITS', 'DOCUMENTS', 'ACCESS', 'REPLACEMENT']) await kit.must(BUYER, 'settle-exit-step', { step, outcome: 'DONE', proof: 'Seen' }, approvalId);
    await kit.must(APPROVER, 'close-approval', { reason: 'Exit complete' }, approvalId);
    for (const action of ['submit-approval', 'review-again', 'approve-vendor', 'suspend-approval']) expect((await kit.act(APPROVER, action, action === 'submit-approval' || action === 'approve-vendor' ? {} : { reason: 'x' }, approvalId)).ok).toBe(false);

    const next = await kit.must(BUYER, 'request-approval', ask);
    expect(await kit.gateway.findRecord('vendorApproval', next.recordId)).toMatchObject({ status: 'DRAFT', previousApproval: 'VA-2027-0001' });
  });

  it('POL-07: waives only what may be waived, with a second person and an end date', async () => {
    const kit = createKit();
    const productId = addProduct(kit, 'Bacopa herb');
    const vendor = await addVendor(kit, 'Green Farm');
    addQuote(kit, vendor, productId, 100);
    passSample(kit, vendor.vendorId, productId);
    const approvalId = await requestApproval(kit, vendor.vendorId, productId);
    const waiver = { reason: 'Coming next week', controls: 'Extra testing', validUntil: '2027-02-10' };
    expect(await kit.act(BUYER, 'ask-for-waiver', { code: 'SAMPLE_PASSED', ...waiver }, approvalId)).toMatchObject({ ok: false, message: expect.stringContaining('never be waived') });
    expect(await kit.act(BUYER, 'ask-for-waiver', { code: 'ORIGIN', ...waiver, validUntil: '2028-01-01' }, approvalId)).toMatchObject({ ok: false });
    await kit.must(BUYER, 'ask-for-waiver', { code: 'ORIGIN', ...waiver }, approvalId);
    await kit.must(BUYER, 'submit-approval', {}, approvalId);
    expect((await kit.act(APPROVER, 'approve-vendor', {}, approvalId)).ok).toBe(false);
    await kit.must(APPROVER, 'approve-waiver', { code: 'ORIGIN' }, approvalId);
    await kit.must(APPROVER, 'approve-vendor', {}, approvalId);
    kit.settings.now = new Date('2027-02-11T06:00:00Z');
    expect((await refusalsFor(kit, approvalId)).join()).toContain('Origin declaration');
  });

  it('EVD-03, EVD-05: a document counts only for its own site, and withdrawing it stops orders', async () => {
    const kit = createKit();
    const productId = addProduct(kit, 'Bacopa herb');
    const vendor = await addVendor(kit, 'Green Farm');
    addQuote(kit, vendor, productId, 100);
    passSample(kit, vendor.vendorId, productId);
    await addVerifiedEvidence(kit, vendor.vendorId, 'ORIGIN_DECLARATION', { coversSite: 'North field' });
    const approvalId = await requestApproval(kit, vendor.vendorId, productId, { supplierSite: 'South field' });
    await kit.must(BUYER, 'submit-approval', {}, approvalId);
    expect(await kit.act(APPROVER, 'approve-vendor', {}, approvalId)).toMatchObject({ ok: false, message: expect.stringContaining('covers North field') });
    const southId = await addVerifiedEvidence(kit, vendor.vendorId, 'ORIGIN_DECLARATION', { coversSite: 'South field' });
    await kit.must(APPROVER, 'approve-vendor', {}, approvalId);
    await kit.must(BUYER, 'withdraw-evidence', { reason: 'Forged' }, southId);
    expect((await refusalsFor(kit, approvalId, { supplierSite: 'South field' })).join()).toContain('Origin declaration');
  });

  it('EVD-02: nobody confirms a document they added', async () => {
    const kit = createKit();
    const vendor = await addVendor(kit, 'Green Farm');
    const evidence = await kit.must(QUALITY, 'add-evidence', { vendorId: vendor.vendorId, evidenceType: 'FOOD_LICENCE', issuer: 'FSSAI', referenceNumber: '1' });
    expect(await kit.act(QUALITY, 'verify-evidence', { checkedWith: 'FSSAI site' }, evidence.recordId)).toMatchObject({ ok: false, code: 'NOT_PERMITTED' });
  });

  it('checks the kind of vendor, the price range and restricted plants', async () => {
    const kit = createKit();
    const productId = addProduct(kit, 'Kutki root', 'Picrorhiza kurrooa');
    for (const [name, price] of [['Farm One', 100], ['Farm Second', 104], ['Farm Three x', 96]] as const) addQuote(kit, await addVendor(kit, name), productId, price);
    const vendor = await addVendor(kit, 'Costly Extracts', { vendorType: 'EXTRACT_MANUFACTURER' });
    addQuote(kit, vendor, productId, 160);
    passSample(kit, vendor.vendorId, productId);
    const approvalId = await requestApproval(kit, vendor.vendorId, productId);
    const submitted = await kit.must(BUYER, 'submit-approval', {}, approvalId);
    const codes = (submitted.data.missing as { code: string }[]).map((item) => item.code);
    expect(codes).toEqual(expect.arrayContaining(['VENDOR_TYPE', 'PRICE_IN_RANGE', 'HARVEST_PERMIT', 'TAX_REGISTRATION', 'FOOD_LICENCE']));
  });

  it('OPS-01: refuses an old version and a lost race', async () => {
    const kit = createKit();
    const { approvalId } = await approvedVendor(kit);
    expect(await kit.act(BUYER, 'suspend-approval', { reason: 'x' }, approvalId, { expectedVersion: 1 })).toMatchObject({ ok: false, code: 'VERSION_CONFLICT' });
    kit.gateway.beforeCompareAndSet = async () => {
      kit.gateway.beforeCompareAndSet = undefined;
      await kit.must(BUYER, 'suspend-approval', { reason: 'other tab' }, approvalId);
    };
    expect(await kit.act(BUYER, 'suspend-approval', { reason: 'this tab' }, approvalId)).toMatchObject({ ok: false, code: 'VERSION_CONFLICT' });
  });
});

describe('policy versions', () => {
  it('POL-01, POL-06: publishes only after a trial, by a second person, and keeps old decisions on the old version', async () => {
    const kit = createKit();
    const { approvalId } = await approvedVendor(kit);
    const draft = await kit.must(BUYER, 'draft-policy', { changeNote: 'Ask growers for a residue report' });
    const rules = { ...DEFAULT_POLICY_RULES, requirements: [...DEFAULT_POLICY_RULES.requirements, { code: 'RESIDUE_ALL', label: 'Residue report for all', anyEvidence: ['RESIDUE_REPORT'], isWaivable: false }] };
    await kit.must(BUYER, 'edit-policy', { rules: JSON.stringify(rules) }, draft.recordId);
    const publish = { effectiveFrom: '2027-01-10', reason: 'Agreed' };
    expect(await kit.act(APPROVER, 'publish-policy', publish, draft.recordId)).toMatchObject({ ok: false, message: expect.stringContaining('See what would change') });
    expect(await kit.must(BUYER, 'try-policy', {}, draft.recordId)).toMatchObject({ data: { changes: [{ approvalId, newlyMissing: ['Residue report for all'] }] } });
    await kit.must(APPROVER, 'publish-policy', publish, draft.recordId);

    expect(await refusalsFor(kit, approvalId)).toEqual([]);
    await kit.must(BUYER, 'ask-for-renewal', {}, approvalId);
    expect(await kit.act(APPROVER, 'renew-approval', {}, approvalId)).toMatchObject({ ok: false, message: expect.stringContaining('Residue report for all') });
  });

  it('POL-01: no version may drop or waive the permanent checks', () => {
    expect(policyProblems(DEFAULT_POLICY_RULES)).toEqual([]);
    expect(policyProblems({ ...DEFAULT_POLICY_RULES, requirements: DEFAULT_POLICY_RULES.requirements.filter((item) => item.code !== 'IDENTITY') })).toEqual([expect.stringContaining('IDENTITY must stay')]);
    expect(policyProblems({ ...DEFAULT_POLICY_RULES, requirements: DEFAULT_POLICY_RULES.requirements.map((item) => (item.code === 'NOT_ON_HOLD' ? { ...item, isWaivable: true } : item)) })).toHaveLength(1);
  });
});
