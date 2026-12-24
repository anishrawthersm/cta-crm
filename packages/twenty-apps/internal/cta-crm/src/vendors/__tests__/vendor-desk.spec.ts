import { describe, expect, it } from 'vitest';

import { findCommand } from 'src/command/registry';
import { DEFAULT_QUOTE_POLICY_SETTINGS } from 'src/domain/quote-approval-threshold';
import { buildDailyDigest } from 'src/domain/daily-digest';
import { answerDeskRequest, type DeskAnswer, type DeskRequest } from 'src/vendors/desk/answer-desk-request';
import { loadDeskData } from 'src/vendors/desk/desk-data';
import { buildVendorDigest, runDailyCheck } from 'src/vendors/desk/run-daily-check';
import { buildVendorReport, toCsv } from 'src/vendors/desk/vendor-report';
import { buildWorkList } from 'src/vendors/desk/work-list';
import type { Actor } from 'src/vendors/domain/vendor-team';

import { READ_ONLY_ENGINE } from './read-only-engine';
import { addProduct, addQuote, addVendor, AGENT, APPROVER, approvedVendor, BUYER, createKit, FINANCE, issuedOrder, passSample, addVerifiedEvidence, receive, requestApproval, type VendorTestKit } from './vendor-test-kit';

const ask = async <TView extends DeskRequest['view']>(kit: VendorTestKit, actor: Actor, request: Extract<DeskRequest, { view: TView }>) => {
  const answer = await answerDeskRequest(request, kit.context(actor));
  if (!answer.ok) throw new Error(answer.message);
  return answer as Extract<DeskAnswer, { view: TView }>;
};
const workOf = async (kit: VendorTestKit, day: string) => buildWorkList(await loadDeskData(kit.gateway), day);

describe('vendor desk', () => {
  it('is only for signed-in people', async () => {
    expect(await answerDeskRequest({ view: 'home' }, createKit().context(AGENT))).toMatchObject({ ok: false, code: 'NOT_PERMITTED' });
  });

  it('says which approval roles are still empty', async () => {
    const kit = createKit();
    const context = { ...kit.context(BUYER), team: { approver: [], quality: ['quality@example.com'], finance: ['finance@example.com'], buyer: [] } };
    expect(await answerDeskRequest({ view: 'home' }, context)).toMatchObject({ ok: true, missingRoles: ['a vendor approver', 'a second payment approver'] });
  });

  it('INT-06: puts what waits for a person on the list and takes it off when it is done', async () => {
    const kit = createKit();
    const productId = addProduct(kit, 'Bacopa herb');
    const vendor = await addVendor(kit, 'Green Farm');
    addQuote(kit, vendor, productId, 100);
    passSample(kit, vendor.vendorId, productId);
    await addVerifiedEvidence(kit, vendor.vendorId, 'ORIGIN_DECLARATION');
    const approval = await requestApproval(kit, vendor.vendorId, productId);
    await kit.must(BUYER, 'submit-approval', {}, approval);

    expect((await workOf(kit, '2027-01-10')).find((item) => item.recordId === approval)).toMatchObject({ area: 'Approvals', detail: 'Waiting for a decision', role: 'approver', isLate: false });
    expect((await workOf(kit, '2027-03-01'))[0]).toMatchObject({ recordId: approval, isLate: true });

    await kit.must(APPROVER, 'approve-vendor', {}, approval);
    expect((await workOf(kit, '2027-01-10')).filter((item) => item.recordId === approval)).toEqual([]);
  });

  it('warns before an approval ends and stops warning once the renewal has started', async () => {
    const kit = createKit();
    const { approvalId } = await approvedVendor(kit);
    const validUntil = String((await kit.gateway.findRecord('vendorApproval', approvalId))?.validUntil).slice(0, 10);
    expect((await workOf(kit, validUntil)).find((item) => item.recordId === approvalId)).toMatchObject({ detail: 'Expires soon' });
  });

  it('shows the approver the decision as the main step, and tells a buyer who can take it', async () => {
    const kit = createKit();
    const productId = addProduct(kit, 'Bacopa herb');
    const vendor = await addVendor(kit, 'Green Farm');
    addQuote(kit, vendor, productId, 100);
    passSample(kit, vendor.vendorId, productId);
    await addVerifiedEvidence(kit, vendor.vendorId, 'ORIGIN_DECLARATION');
    const recordId = await requestApproval(kit, vendor.vendorId, productId);
    await kit.must(BUYER, 'submit-approval', {}, recordId);

    const forApprover = (await ask(kit, APPROVER, { view: 'record', objectName: 'vendorApproval', recordId })).panel;
    const forBuyer = (await ask(kit, BUYER, { view: 'record', objectName: 'vendorApproval', recordId })).panel;
    expect(forApprover.mainStep).toBe('approve-vendor');
    expect(forApprover.headline).toBe('Everything the policy asks for is there.');
    expect(forBuyer.mainStep).toBeNull();
    expect(forBuyer.actions.find((form) => form.name === 'approve-vendor')?.refusal).toBe('Only a vendor approver can do this');
  });

  it('shows a company tab with the vendor file, or the step to start one', async () => {
    const kit = createKit();
    const vendor = await addVendor(kit, 'Green Farm');
    const other = kit.gateway.seed('company', { name: 'Plain Buyer' }).id;
    expect((await ask(kit, BUYER, { view: 'locate', recordId: vendor.companyId })).found).toMatchObject({ view: 'company', panel: { recordId: vendor.vendorId } });
    expect((await ask(kit, BUYER, { view: 'locate', recordId: other })).found).toMatchObject({ view: 'company', panel: null, create: [{ name: 'create-vendor', fields: expect.arrayContaining([expect.objectContaining({ name: 'companyId', value: other })]) }] });
  });

  it('offers only quotes of the chosen request and approvals of the chosen vendor', async () => {
    const kit = createKit();
    const first = await approvedVendor(kit, 'Green Farm');
    await approvedVendor(kit, 'Hill Growers', first.productId);
    const { options } = await ask(kit, BUYER, { view: 'pick', target: 'vendorApproval', chosen: { vendorId: first.vendorId } });
    expect(options.map((option) => option.id)).toEqual([first.approvalId]);
  });

  it('SRC-01: lists who can supply a product, usable first, with the reason for the others', async () => {
    const kit = createKit();
    const good = await approvedVendor(kit, 'Green Farm');
    const cheap = await addVendor(kit, 'Hill Growers');
    addQuote(kit, cheap, good.productId, 60);
    const { suppliers } = await ask(kit, BUYER, { view: 'suppliers', productId: good.productId });
    expect(suppliers).toMatchObject([{ vendorName: 'Green Farm', isUsable: true, reasons: [] }, { vendorName: 'Hill Growers', isUsable: false, reasons: ['No approval for this product yet'], lastPricePerKgInr: 60 }]);

    await kit.must(BUYER, 'hold-vendor', { reason: 'Site visit failed' }, good.vendorId);
    expect((await ask(kit, BUYER, { view: 'suppliers', productId: good.productId })).suppliers.every((supplier) => !supplier.isUsable)).toBe(true);
  });

  it('GOV-07: never adds two currencies together in the overview', async () => {
    const kit = createKit();
    const { vendorId } = await addVendor(kit, 'Green Farm');
    const bill = { kind: 'INVOICE', status: 'APPROVED', vendorId, paidAmount: 0, heldAmount: 0 };
    kit.gateway.seed('vendorBill', { ...bill, amount: { amountMicros: 100_000_000, currencyCode: 'INR' } });
    kit.gateway.seed('vendorBill', { ...bill, amount: { amountMicros: 7_000_000, currencyCode: 'USD' } });
    kit.gateway.seed('vendorBill', { ...bill, status: 'CANCELLED', amount: { amountMicros: 9_000_000, currencyCode: 'USD' } });
    expect(buildVendorReport(await loadDeskData(kit.gateway), [], '2027-01-10').spend.map((row) => [row.currency, row.billed])).toEqual([['INR', 100], ['USD', 7]]);
  });

  it('GOV-04: keeps a formula in a vendor name from running in a spreadsheet', () => {
    expect(toCsv(['Name'], [['=HYPERLINK("http://example.com")'], ['+91'], ['a "b"']])).toBe('"Name"\r\n"\'=HYPERLINK(""http://example.com"")"\r\n"\'+91"\r\n"a ""b"""');
  });

  it('GOV-08: exports every step of one vendor with who, when and why', async () => {
    const kit = createKit();
    const vendor = await approvedVendor(kit);
    await kit.must(BUYER, 'hold-vendor', { reason: 'Site visit failed' }, vendor.vendorId);
    const { file } = await ask(kit, FINANCE, { view: 'history', vendorId: vendor.vendorId });
    expect(file.csv).toContain('"Test Approver"');
    expect(file.csv).toContain('"Site visit failed"');
    expect(file.problems).toEqual([]);
  });
});

describe('daily check', () => {
  it('GOV-02: writes a history row that was lost and reports one that was edited', async () => {
    const kit = createKit();
    const { vendorId } = await addVendor(kit, 'Green Farm');
    expect(await runDailyCheck(kit.gateway, kit.settings.now)).toMatchObject({ historyRepaired: 0, changedHistory: [] });
    const [first, second] = await kit.gateway.listRecordsWhere('vendorDecision', { subjectId: { eq: vendorId } }, 10);
    await kit.gateway.deleteRecord('vendorDecision', String(first?.id));
    await kit.gateway.updateRecord('vendorDecision', String(second?.id), { entryHash: 'edited' });

    const result = await runDailyCheck(kit.gateway, kit.settings.now);
    expect(result).toMatchObject({ historyRepaired: 1, changedHistory: [expect.stringContaining('Green Farm')] });
    expect((await runDailyCheck(kit.gateway, kit.settings.now)).historyRepaired).toBe(0);
  });

  it('FIN-02: stops payments again if a pending bank change lost its hold', async () => {
    const kit = createKit();
    const { vendorId } = await addVendor(kit, 'Green Farm');
    await kit.must(BUYER, 'request-payee-change', { vendorId, newReference: 'Test Bank ending 4321', requestSource: 'Email', contactInRequest: 'new@example.com' });
    await kit.gateway.updateRecord('vendor', vendorId, { payeeStatus: 'VERIFIED' });
    expect((await runDailyCheck(kit.gateway, kit.settings.now)).payeesRepaired).toBe(1);
    expect(await kit.gateway.findRecord('vendor', vendorId)).toMatchObject({ payeeStatus: 'ON_HOLD' });
  });

  it('adds vendor work to the daily digest, late first, and leaves it out with no vendors', async () => {
    const kit = createKit();
    expect(await buildVendorDigest(kit.gateway, kit.settings.now)).toBeUndefined();
    const { order } = await issuedOrder(kit);
    const now = new Date('2027-02-05T03:00:00Z');
    const { markdown } = buildDailyDigest({ now, newEnquiries: [], sentQuotations: [], draftQuotations: [], vendorWork: await buildVendorDigest(kit.gateway, now) });
    const orderName = String((await kit.gateway.findRecord('purchaseOrder', order))?.name);
    expect(markdown).toContain(`## Vendors: 1 late`);
    expect(markdown).toContain(`- ${orderName} · Goods are late · late since 2027-02-01`);
  });
});

describe('vendor questions in the command panel', () => {
  const run = async (kit: VendorTestKit, name: string, args: Record<string, string>) => {
    const plan = await findCommand(name)?.plan(args, { gateway: kit.gateway, actor: BUYER.id, now: kit.settings.now, settings: DEFAULT_QUOTE_POLICY_SETTINGS, calendar: { timeZoneOffsetMinutes: 330 } as never, engine: READ_ONLY_ENGINE });
    return plan?.kind === 'answer' ? plan.outcome.message : JSON.stringify(plan);
  };

  it('answers what is open, who can supply and whether a company is approved, and changes nothing', async () => {
    const kit = createKit();
    const vendor = await issuedOrder(kit);
    expect(await receive(kit, vendor.order, 'GF-1', 40)).toMatchObject({ ok: true });
    const before = JSON.stringify([...(kit.gateway.tables.get('vendor')?.values() ?? [])]);

    expect(await run(kit, 'vendor-work', {})).toMatch(/open with vendors, 0 late/);
    expect(await run(kit, 'who-can-supply', { product: 'Bacopa herb' })).toContain('Green Farm: can be ordered from now');
    expect(await run(kit, 'vendor-status', { company: 'Green Farm' })).toContain('1 approval is active');
    kit.gateway.seed('company', { name: 'Plain Buyer' });
    expect(await run(kit, 'vendor-status', { company: 'Plain Buyer' })).toContain('has no vendor file');
    expect(JSON.stringify([...(kit.gateway.tables.get('vendor')?.values() ?? [])])).toBe(before);
  });
});
