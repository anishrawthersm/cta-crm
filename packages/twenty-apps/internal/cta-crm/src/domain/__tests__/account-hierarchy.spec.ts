import { describe, expect, it } from 'vitest';

import { accountGroupLabels, buildGroupRollup, checkParentChange, findHierarchyProblems, setParentCompany } from '../account-hierarchy';
import { InMemoryCrmGateway } from '../testing/in-memory-crm-gateway';

// Made-up group: Herbalis Group → Herbalis Europe → Hamburg plant; Herbalis Group → Pune plant.
const COMPANIES = [
  { id: 'g', name: 'Herbalis Group', parentCompanyId: null },
  { id: 'r1', name: 'Herbalis Europe', parentCompanyId: 'g' },
  { id: 'p1', name: 'Herbalis Hamburg plant', parentCompanyId: 'r1' },
  { id: 'p2', name: 'Herbalis Pune plant', parentCompanyId: 'g' },
  { id: 'x', name: 'Unrelated Botanicals', parentCompanyId: null },
];

describe('parent company checks', () => {
  it('accepts a company under a parent and taking it out again', () => {
    expect(checkParentChange(COMPANIES, 'x', 'p2')).toBeUndefined();
    expect(checkParentChange(COMPANIES, 'p2', null)).toBeUndefined();
  });

  it('refuses a company as its own parent', () => {
    expect(checkParentChange(COMPANIES, 'x', 'x')?.code).toBe('SAME_COMPANY');
  });

  it('refuses A under B when B is already under A, directly or further down', () => {
    expect(checkParentChange(COMPANIES, 'r1', 'p1')).toEqual({ code: 'LOOP', message: 'Herbalis Hamburg plant is already under Herbalis Europe, so this would make a loop' });
    expect(checkParentChange(COMPANIES, 'g', 'p1')?.code).toBe('LOOP');
  });

  it('refuses a fifth level', () => {
    // g(1) → r1(2) → p1(3) → x(4) is allowed; a company with a child of its own under p1 is not.
    expect(checkParentChange(COMPANIES, 'x', 'p1')).toBeUndefined();
    const withChild = [...COMPANIES, { id: 'y', name: 'Unit', parentCompanyId: 'x' }];
    expect(checkParentChange(withChild, 'x', 'p1')).toEqual({ code: 'TOO_DEEP', message: 'This would make a group 5 levels deep; the limit is 4' });
  });

  it('refuses unknown companies', () => {
    expect(checkParentChange(COMPANIES, 'nope', 'g')?.code).toBe('NOT_FOUND');
    expect(checkParentChange(COMPANIES, 'x', 'nope')?.code).toBe('NOT_FOUND');
  });

  it('finds loops and over-deep groups left by direct edits, once each', () => {
    const edited = [
      ...COMPANIES,
      { id: 'a', name: 'Loop A', parentCompanyId: 'b' },
      { id: 'b', name: 'Loop B', parentCompanyId: 'a' },
      { id: 'd2', name: 'Deep 2', parentCompanyId: 'd1' },
      { id: 'd1', name: 'Deep 1', parentCompanyId: null },
      { id: 'd3', name: 'Deep 3', parentCompanyId: 'd2' },
      { id: 'd4', name: 'Deep 4', parentCompanyId: 'd3' },
      { id: 'd5', name: 'Deep 5', parentCompanyId: 'd4' },
    ];
    expect(findHierarchyProblems(edited)).toEqual(['Loop in the parent chain of Loop A', 'Group Deep 1 is 5 levels deep; the limit is 4']);
    expect(findHierarchyProblems(COMPANIES)).toEqual([]);
  });

  it('labels each group member with the top company and leaves single companies blank', () => {
    expect(Object.fromEntries(accountGroupLabels(COMPANIES))).toEqual({ g: 'Herbalis Group', r1: 'Herbalis Group', p1: 'Herbalis Group', p2: 'Herbalis Group', x: null });
  });
});

describe('setParentCompany', () => {
  const seeded = () => {
    const gateway = new InMemoryCrmGateway();
    for (const company of COMPANIES) gateway.seed('company', { ...company, accountGroup: company.id === 'x' ? null : 'Herbalis Group' });
    return gateway;
  };

  it('moves a company into a group and relabels the members whose group changed', async () => {
    const gateway = seeded();
    const result = await setParentCompany(gateway, { companyId: 'x', parentCompanyId: 'p2', actor: 'system' });

    expect(result).toEqual({ ok: true, companyId: 'x', parentCompanyId: 'p2', groupUpdates: 1 });
    expect(await gateway.findRecord('company', 'x')).toMatchObject({ parentCompanyId: 'p2', accountGroup: 'Herbalis Group' });
  });

  it('splits a region off into its own group', async () => {
    const gateway = seeded();
    await setParentCompany(gateway, { companyId: 'r1', parentCompanyId: null, actor: 'system' });

    expect((await gateway.findRecord('company', 'r1'))?.accountGroup).toBe('Herbalis Europe');
    expect((await gateway.findRecord('company', 'p1'))?.accountGroup).toBe('Herbalis Europe');
    expect((await gateway.findRecord('company', 'p2'))?.accountGroup).toBe('Herbalis Group');
  });

  it('writes nothing when it refuses a loop', async () => {
    const gateway = seeded();
    const result = await setParentCompany(gateway, { companyId: 'g', parentCompanyId: 'p1', actor: 'system' });

    expect(result).toMatchObject({ ok: false, code: 'VALIDATION_FAILED', details: { reason: 'LOOP' } });
    expect((await gateway.findRecord('company', 'g'))?.parentCompanyId).toBeNull();
  });
});

describe('group roll-up', () => {
  const NOW = new Date('2026-12-17T03:00:00Z');
  const FX = { INR: 1, USD: 84, EUR: 91 };
  const money = (amount: number, currencyCode = 'INR') => ({ amountMicros: amount * 1_000_000, currencyCode });
  const OPPORTUNITIES = [
    { id: 'o1', companyId: 'p1', stage: 'PROPOSAL', amount: money(300_000) },
    { id: 'o2', companyId: 'r1', stage: 'NEW', amount: money(2_000, 'USD') },
    { id: 'o3', companyId: 'r1', stage: 'MEETING', amount: money(500_000, 'JPY') },
    { id: 'w1', companyId: 'p2', stage: 'CUSTOMER', closeOutcome: 'WON', closedAt: '2026-03-01T06:00:00Z', amount: money(500_000) },
    { id: 'w2', companyId: 'p2', stage: 'CUSTOMER', closeOutcome: 'WON', closedAt: '2026-12-10T06:00:00Z', amount: money(1_000, 'EUR') },
    // Closed 30 Nov 2025: before the twelve months that start 17 Dec 2025.
    { id: 'w3', companyId: 'g', stage: 'CUSTOMER', closeOutcome: 'WON', closedAt: '2025-11-30T06:00:00Z', amount: money(900_000) },
    { id: 'l1', companyId: 'p1', stage: 'PROPOSAL', closeOutcome: 'LOST', closedAt: '2026-12-01T06:00:00Z', amount: money(400_000) },
    { id: 'o4', companyId: 'x', stage: 'NEW', amount: money(100_000) },
  ];
  const ENQUIRIES = [
    { id: 'e1', buyerId: 'g', status: 'NEW' },
    { id: 'e2', buyerId: 'p1', status: 'QUALIFIED' },
    { id: 'e3', buyerId: 'p2', status: 'QUOTED' },
    { id: 'e4', buyerId: 'p2', status: 'CONVERTED' },
    { id: 'e5', buyerId: 'x', status: 'NEW' },
  ];
  const input = (companyId: string) => ({ now: NOW, companyId, companies: COMPANIES.map((company) => ({ ...company, healthBand: company.id === 'p2' ? 'AT_RISK' : 'HEALTHY' })), opportunities: OPPORTUNITIES, enquiries: ENQUIRIES, fxRatesToInr: FX });

  it('sums open pipeline, won value in the last 12 months and open enquiries across the whole group', () => {
    const rollup = buildGroupRollup(input('g'));

    // Open: o1 ₹3,00,000 + o2 $2,000 × 84 = ₹1,68,000; o3 in JPY has no rate. Won: w1 ₹5,00,000 + w2 €1,000 × 91.
    expect(rollup).toMatchObject({
      name: 'Herbalis Group',
      members: 4,
      openPipelineInr: 468_000,
      openDeals: 3,
      wonLast12MonthsInr: 591_000,
      wonDeals: 2,
      openEnquiries: 3,
      unvaluedDeals: 1,
      atRiskMembers: 1,
      window: { from: '2025-12-17T03:00:00.000Z', to: '2026-12-17T03:00:00.000Z' },
    });
    expect(rollup?.byMember.find((member) => member.companyId === 'p2')).toEqual({ companyId: 'p2', name: 'Herbalis Pune plant', openPipelineInr: 0, openDeals: 0, wonLast12MonthsInr: 591_000, wonDeals: 2, openEnquiries: 1, healthBand: 'AT_RISK' });
  });

  it('rolls up a region with only what sits under it', () => {
    expect(buildGroupRollup(input('r1'))).toMatchObject({ members: 2, openPipelineInr: 468_000, wonLast12MonthsInr: 0, openEnquiries: 1, atRiskMembers: 0 });
  });

  it('returns nothing for an unknown company', () => {
    expect(buildGroupRollup(input('nope'))).toBeUndefined();
  });
});
