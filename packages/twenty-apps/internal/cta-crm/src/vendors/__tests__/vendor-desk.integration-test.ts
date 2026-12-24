import { beforeAll, describe, expect, it } from 'vitest';

import { graphql, postRoute, uniqueSuffix } from 'src/__tests__/twenty-test-client';
import type { DeskCompany, DeskHome, DeskRecord } from 'src/vendors/desk/answer-desk-request';
import type { SupplierMatch } from 'src/vendors/desk/vendor-search';

import { APPROVER, approveLiveVendor, BUYER, configureVendorTeam, must } from './live-vendor-kit';

const ask = <TAnswer>(email: string, request: Record<string, unknown>) => postRoute<TAnswer>('/vendors/desk', request, email);

describe('vendor desk and daily check on a live Twenty', () => {
  beforeAll(configureVendorTeam);

  it('finds the right record for a tab, lists open work and suppliers, and repairs a lost history row', async () => {
    const { companyId, productId, vendorId, approvalId } = await approveLiveVendor(`Desk ${uniqueSuffix()}`);

    expect(await ask<{ found: DeskRecord }>(APPROVER, { view: 'locate', recordId: approvalId })).toMatchObject({ ok: true, found: { view: 'record', panel: { recordId: approvalId, headline: 'Orders can be placed inside this scope.' } } });
    expect(await ask<{ found: DeskCompany }>(BUYER, { view: 'locate', recordId: companyId })).toMatchObject({ ok: true, found: { view: 'company', panel: { recordId: vendorId } } });
    expect(await ask(BUYER, { view: 'record', objectName: 'vendor', recordId: '00000000-0000-4000-8000-000000000000' })).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect((await ask<{ suppliers: SupplierMatch[] }>(BUYER, { view: 'suppliers', productId })).suppliers).toMatchObject([{ vendorId, isUsable: true }]);

    const change = (await must(BUYER, 'request-payee-change', { vendorId, newReference: 'Test Bank ending 4321', requestSource: 'Email', contactInRequest: 'new@example.com' })).recordId;
    expect((await ask<DeskHome>(BUYER, { view: 'home' })).work.map((item) => item.recordId)).toContain(change);

    const rows = await graphql<{ vendorDecisions: { edges: { node: { id: string } }[] } }>('query ($id: UUID!) { vendorDecisions(filter: { vendorId: { eq: $id } }) { edges { node { id } } } }', { id: vendorId });
    await graphql('mutation ($id: UUID!) { destroyVendorDecision(id: $id) { id } }', { id: rows.vendorDecisions.edges[0]?.node.id });
    expect(await postRoute('/vendors/daily-check', {}, APPROVER)).toMatchObject({ ok: true, historyRepaired: 1, changedHistory: [] });
  });
});
