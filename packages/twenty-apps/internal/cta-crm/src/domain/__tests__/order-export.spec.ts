import { beforeEach, describe, expect, it } from 'vitest';

import { csvCell, csvErpAdapter, ORDER_CSV_COLUMNS } from '../erp-adapter';
import { createRenewalOpportunities, exportOrderRequests, recordErpDecision } from '../order-export.commands';
import { InMemoryCrmGateway } from '../testing/in-memory-crm-gateway';

const payload = (key: string, buyer = 'Hamburg Botanicals GmbH') => ({
  schemaVersion: 'order-request-v1',
  requestKey: key,
  quotation: { id: 'q-1', name: 'Q-1', revision: 2 },
  buyer: { id: 'co-1', name: buyer, gstin: null },
  lines: [{ lineId: 'q-1:1', productId: 'p-1', quantityKg: 500, pricePerKg: { amountMicros: '42500000', currencyCode: 'USD' } }],
  terms: { incoterm: 'CIF', incotermPlace: 'Hamburg', paymentTerms: 'LC at sight', leadTimeDays: 21 },
});

describe('ERP CSV export', () => {
  let gateway: InMemoryCrmGateway;

  beforeEach(() => {
    gateway = new InMemoryCrmGateway();
    gateway.seed('orderRequest', { id: 'or-1', requestKey: 'quotation:q-1:rev:2', status: 'PENDING', payload: payload('quotation:q-1:rev:2'), requestedAt: '2026-12-07T09:00:00.000Z', erpReference: null });
    gateway.seed('orderRequest', { id: 'or-2', requestKey: 'quotation:q-2:rev:1', status: 'ACCEPTED', payload: payload('quotation:q-2:rev:1'), requestedAt: '2026-09-01T09:00:00.000Z', decidedAt: '2026-09-02T09:00:00.000Z' });
  });

  it('exports each pending request once, with amounts, and can re-download the batch', async () => {
    const first = await exportOrderRequests(gateway, csvErpAdapter, {}, new Date('2026-12-07T10:00:00Z'));
    const second = await exportOrderRequests(gateway, csvErpAdapter, {}, new Date('2026-12-07T11:00:00Z'));

    expect(first).toMatchObject({ ok: true, count: 1, batchId: '20261207T100000Z', fileName: 'cta-order-requests-20261207T100000Z.csv' });
    const lines = first.ok ? first.body.replace('﻿', '').trim().split('\r\n') : [];
    expect(lines[0]).toBe(ORDER_CSV_COLUMNS.join(','));
    expect(lines[1]).toBe('quotation:q-1:rev:2,q-1,Q-1,2,Hamburg Botanicals GmbH,,q-1:1,p-1,500,42.50,USD,21250.00,CIF,Hamburg,LC at sight,21,2026-12-07T09:00:00.000Z');
    expect(second).toMatchObject({ ok: true, count: 0 });
    expect(await exportOrderRequests(gateway, csvErpAdapter, { batchId: '20261207T100000Z' })).toMatchObject({ ok: true, count: 1 });
  });

  it('neutralises spreadsheet formulas and quotes commas', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('Acme, Ltd')).toBe('"Acme, Ltd"');
    expect(csvCell(null)).toBe('');
  });

  it('records the ERP answer once and flags a conflicting second answer', async () => {
    expect(await recordErpDecision(gateway, { requestKey: 'quotation:q-1:rev:2', decision: 'ACCEPTED', erpReference: 'TALLY-SO-0042' }, new Date('2026-12-08T09:00:00Z'))).toMatchObject({ ok: true, outcome: 'recorded' });
    expect(await recordErpDecision(gateway, { requestKey: 'quotation:q-1:rev:2', decision: 'ACCEPTED' })).toMatchObject({ ok: true, outcome: 'already_recorded' });
    expect(await recordErpDecision(gateway, { requestKey: 'quotation:q-1:rev:2', decision: 'REJECTED' })).toMatchObject({ ok: false, code: 'TRANSITION_NOT_ALLOWED' });
    expect(gateway.all('orderRequest')[0]).toMatchObject({ status: 'NEEDS_RECONCILIATION', erpReference: 'TALLY-SO-0042' });
  });

  it('creates one renewal opportunity per accepted order inside the lead window', async () => {
    expect(await createRenewalOpportunities(gateway, { now: new Date('2026-11-01T00:00:00Z') })).toMatchObject({ created: 0 });
    expect(await createRenewalOpportunities(gateway, { now: new Date('2026-11-20T00:00:00Z') })).toMatchObject({ created: 1 });
    expect(await createRenewalOpportunities(gateway, { now: new Date('2026-11-21T00:00:00Z') })).toMatchObject({ created: 0 });
    expect(gateway.all('opportunity')[0]).toMatchObject({ stage: 'NEW', sourceEnquiryKey: 'renewal:or-2', companyId: 'co-1', closeDate: '2026-12-01T09:00:00.000Z' });
  });
});
