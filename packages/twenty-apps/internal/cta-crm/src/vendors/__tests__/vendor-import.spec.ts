import { describe, expect, it } from 'vitest';

import { importVendors } from 'src/vendors/import/import-vendors';

import { addVendor, AGENT, createKit, VALID_GSTIN, type VendorTestKit } from './vendor-test-kit';

const SHEET = [
  'Vendor name,Code,Type,Country,GST No,Ledger group',
  `North Farm,T-1,Grower,India,${VALID_GSTIN},Creditors`,
  'South Traders,T-2,Raw material trader,IN,,Creditors',
  'East Mills,T-3,Magician,IN,,Creditors',
  'West Oils,T-4,Raw material trader,IN,29AAGCB7383J1Z5,Creditors',
  'North Farm,T-9,Grower,IN,,Creditors',
  ',T-5,Raw material trader,IN,,Creditors',
  'No Type Co,T-6,,IN,,Creditors',
].join('\n');

const run = (kit: VendorTestKit, csv: string, isTrial = false) => importVendors({ csv, system: 'Tally', isTrial }, kit.context(AGENT));

describe('vendor import', () => {
  it('OPS-03: changes nothing in a trial and accounts for every line', async () => {
    const kit = createKit();
    const trial = await run(kit, SHEET, true);
    expect(trial).toMatchObject({ isComplete: true, counts: { NEW: 2, CHANGED: 0, SAME: 0, SET_ASIDE: 5 }, ignoredHeaders: ['Ledger group'] });
    expect(await kit.gateway.listRecords('vendor', 10)).toEqual([]);
    expect(await kit.gateway.listRecords('company', 10)).toEqual([]);
    expect(trial.rows.filter((row) => row.outcome === 'SET_ASIDE').map((row) => [row.row, row.detail])).toEqual([
      [4, expect.stringContaining('"Magician" is not a known type')],
      [5, 'The GSTIN has a typing mistake: its last character does not fit'],
      [6, 'Repeats line 2 of the sheet'],
      [7, 'The vendor name is empty'],
      [8, 'The type of vendor is missing, so it cannot be added'],
    ]);
  });

  it('adds what the trial promised, approves nobody, and finds nothing new the second time', async () => {
    const kit = createKit();
    const trial = await run(kit, SHEET, true);
    const first = await run(kit, SHEET);
    expect(first.counts).toEqual(trial.counts);
    const vendors = await kit.gateway.listRecords('vendor', 10);
    expect(vendors.map((vendor) => [vendor.name, vendor.identityStatus, vendor.externalIds])).toEqual([['North Farm', 'UNVERIFIED', [{ system: 'Tally', value: 'T-1' }]], ['South Traders', 'UNVERIFIED', [{ system: 'Tally', value: 'T-2' }]]]);
    expect(await kit.gateway.listRecords('vendorApproval', 10)).toEqual([]);
    expect((await run(kit, SHEET)).counts).toEqual({ NEW: 0, CHANGED: 0, SAME: 2, SET_ASIDE: 5 });
  });

  it('follows the code when a vendor was renamed, keeps what an empty cell leaves out, and asks for a new check', async () => {
    const kit = createKit();
    const { vendorId } = await addVendor(kit, 'Green Farm');
    await kit.must(AGENT, 'link-external-number', { system: 'Tally', value: 'T-7' }, vendorId);
    const before = await kit.gateway.findRecord('vendor', vendorId);
    const result = await run(kit, 'Party,Code,Legal name,PAN\nGreen Farm Exports,T-7,Green Farm Exports LLP,');
    expect(result.rows).toMatchObject([{ outcome: 'CHANGED', detail: 'Changes legalName. The identity needs a fresh check' }]);
    expect(await kit.gateway.findRecord('vendor', vendorId)).toMatchObject({ legalName: 'Green Farm Exports LLP', panNumber: before?.panNumber, identityStatus: 'UNVERIFIED' });
  });

  it('sets a line aside when its code and its name point to different vendors', async () => {
    const kit = createKit();
    const { vendorId } = await addVendor(kit, 'Green Farm');
    await addVendor(kit, 'Hill Growers');
    await kit.must(AGENT, 'link-external-number', { system: 'Tally', value: 'T-7' }, vendorId);
    expect((await run(kit, 'Party,Code\nHill Growers,T-7')).rows).toMatchObject([{ outcome: 'SET_ASIDE', detail: expect.stringContaining('point to different vendors') }]);
  });

  it('reads nothing from a line that names an excluded party', async () => {
    const kit = createKit();
    const result = await run(kit, 'Party,Type\nSA Rawther Spices,Raw material trader');
    expect(result.rows).toMatchObject([{ vendor: 'Not shown', outcome: 'SET_ASIDE' }]);
    expect(await kit.gateway.listRecords('company', 10)).toEqual([]);
  });
});
