import { beforeEach, describe, expect, it } from 'vitest';

import { OPPORTUNITY_TRANSITION_POLICY } from '../opportunity-transitions';
import { derivedForecastCategory, forecastCategoryOf, setForecastCategory } from '../pipeline-forecast';
import { InMemoryCrmGateway } from '../testing/in-memory-crm-gateway';
import { transitionRecord } from '../transition-record.command';

const NOW = new Date('2026-12-14T06:00:00.000Z');
const INR = (rupees: number) => ({ amountMicros: rupees * 1_000_000, currencyCode: 'INR' });

describe('deal stage gates and close reasons', () => {
  let gateway: InMemoryCrmGateway;
  const move = (recordId: string, toStage: string, extra: { fields?: Record<string, unknown>; reason?: string; expectedVersion?: number } = {}) =>
    transitionRecord(gateway, OPPORTUNITY_TRANSITION_POLICY, { recordId, toStage, expectedVersion: extra.expectedVersion ?? 1, actor: 'workspaceMember:gagana', ...extra }, NOW);

  beforeEach(() => {
    gateway = new InMemoryCrmGateway();
  });

  it('needs a company before screening and a quotation before PROPOSAL', async () => {
    const deal = gateway.seed('opportunity', { stage: 'NEW', stageVersion: 1, amount: INR(300_000) });

    expect(await move(deal.id, 'SCREENING')).toMatchObject({ ok: false, code: 'MISSING_REQUIRED_FIELDS', details: { missingFields: ['company'] } });
    await gateway.updateRecord('opportunity', deal.id, { companyId: 'company-1' });
    expect(await move(deal.id, 'PROPOSAL')).toMatchObject({
      ok: false,
      message: "Fill a quotation on one of this deal's enquiries before moving to PROPOSAL",
    });

    const enquiry = gateway.seed('enquiry', { opportunityId: deal.id, status: 'QUOTED' });
    gateway.seed('quotation', { enquiryId: enquiry.id, status: 'DRAFT' });
    expect(await move(deal.id, 'PROPOSAL')).toMatchObject({ ok: true, fromStage: 'NEW', toStage: 'PROPOSAL', version: 2 });
  });

  it('refuses to lose a deal without a reason from the CTA list, and asks for a note on Other', async () => {
    const deal = gateway.seed('opportunity', { stage: 'MEETING', stageVersion: 1, companyId: 'company-1' });

    const refused = await move(deal.id, 'LOST');
    expect(refused).toMatchObject({ ok: false, code: 'MISSING_REQUIRED_FIELDS' });
    expect(refused.ok === false && refused.message).toBe(
      'Fill closeReason (one of: Price, Quality or COA, Lead time, Minimum order quantity, Competitor, Buyer went quiet, Other (see note)) before moving to LOST',
    );
    expect(await move(deal.id, 'LOST', { fields: { closeReason: 'CHEAPER_ELSEWHERE' } })).toMatchObject({ ok: false, code: 'MISSING_REQUIRED_FIELDS' });
    expect(await move(deal.id, 'LOST', { fields: { closeReason: 'OTHER' } })).toMatchObject({ ok: false, details: { missingFields: ['closeNote (say why when the reason is Other)'] } });
    expect(gateway.all('stageTransition')).toHaveLength(0);
  });

  it('loses a deal: keeps its last stage, marks the outcome and close time, and records LOST in history', async () => {
    const deal = gateway.seed('opportunity', { stage: 'PROPOSAL', stageVersion: 1, companyId: 'company-1' });

    expect(await move(deal.id, 'LOST', { fields: { closeReason: 'COMPETITOR' } })).toMatchObject({ ok: true, fromStage: 'PROPOSAL', toStage: 'LOST', version: 2 });
    expect(await gateway.findRecord('opportunity', deal.id)).toMatchObject({ stage: 'PROPOSAL', closeOutcome: 'LOST', closeReason: 'COMPETITOR', closedAt: NOW.toISOString(), stageVersion: 2 });
    expect(gateway.all('stageTransition')[0]).toMatchObject({ fromStage: 'PROPOSAL', toStage: 'LOST', rulesVersion: 'opportunity-2026-12-17' });
    // A lost deal cannot jump straight to won.
    expect(await move(deal.id, 'CUSTOMER', { expectedVersion: 2, fields: { closeReason: 'PRICE', amount: INR(1) } })).toMatchObject({ ok: false, code: 'TRANSITION_NOT_ALLOWED' });
  });

  it('wins only for a win reason, and reopening needs a reason and clears the close', async () => {
    const deal = gateway.seed('opportunity', { stage: 'PROPOSAL', stageVersion: 1, companyId: 'company-1', amount: INR(500_000) });

    expect(await move(deal.id, 'CUSTOMER', { fields: { closeReason: 'BUYER_WENT_QUIET' } })).toMatchObject({ ok: false, code: 'MISSING_REQUIRED_FIELDS' });
    expect(await move(deal.id, 'CUSTOMER', { fields: { closeReason: 'QUALITY_OR_COA' } })).toMatchObject({ ok: true, version: 2 });
    expect(await gateway.findRecord('opportunity', deal.id)).toMatchObject({ stage: 'CUSTOMER', closeOutcome: 'WON', closeReason: 'QUALITY_OR_COA' });

    expect(await move(deal.id, 'PROPOSAL', { expectedVersion: 2 })).toMatchObject({ ok: false, details: { missingFields: ['reason'] } });
    expect(await move(deal.id, 'PROPOSAL', { expectedVersion: 2, reason: 'Buyer cancelled the PO' })).toMatchObject({ ok: true, version: 3 });
    expect(await gateway.findRecord('opportunity', deal.id)).toMatchObject({ stage: 'PROPOSAL', closeOutcome: null, closeReason: null, closeNote: null, closedAt: null });
  });

  it('reopens a lost deal into an open stage with a reason', async () => {
    const deal = gateway.seed('opportunity', { stage: 'MEETING', stageVersion: 4, closeOutcome: 'LOST', closeReason: 'PRICE', closedAt: '2026-12-01T00:00:00.000Z', companyId: 'c' });

    expect(await move(deal.id, 'MEETING', { expectedVersion: 4, reason: 'Buyer came back after the price revision' })).toMatchObject({ ok: true, fromStage: 'LOST', toStage: 'MEETING' });
    expect(await gateway.findRecord('opportunity', deal.id)).toMatchObject({ stage: 'MEETING', closeOutcome: null, closedAt: null });
  });
});

describe('forecast category', () => {
  let gateway: InMemoryCrmGateway;

  beforeEach(() => {
    gateway = new InMemoryCrmGateway();
  });

  it('defaults from the stage: early stages PIPELINE, proposal BEST_CASE, won CLOSED, lost OMITTED', () => {
    expect(['NEW', 'SCREENING', 'MEETING', 'PROPOSAL', 'CUSTOMER'].map((stage) => derivedForecastCategory({ stage }))).toEqual(['PIPELINE', 'PIPELINE', 'PIPELINE', 'BEST_CASE', 'CLOSED']);
    expect(derivedForecastCategory({ stage: 'PROPOSAL', closeOutcome: 'LOST' })).toBe('OMITTED');
  });

  it('lets the owner override an open deal and keeps who and when; the close always wins over the override', () => {
    expect(forecastCategoryOf({ stage: 'MEETING', forecastCategory: 'COMMIT' })).toBe('COMMIT');
    expect(forecastCategoryOf({ stage: 'CUSTOMER', closeOutcome: 'WON', forecastCategory: 'OMITTED' })).toBe('CLOSED');
    expect(forecastCategoryOf({ stage: 'NEW', forecastCategory: 'CLOSED' })).toBe('PIPELINE');
  });

  it('needs an amount and a close date to forecast as COMMIT, then records the override', async () => {
    const deal = gateway.seed('opportunity', { stage: 'PROPOSAL', stageVersion: 1, amount: INR(200_000), closeDate: null });

    expect(await setForecastCategory(gateway, { recordId: deal.id, category: 'COMMIT', actor: 'workspaceMember:anish' }, NOW)).toMatchObject({
      ok: false,
      code: 'MISSING_REQUIRED_FIELDS',
      message: 'Fill closeDate before forecasting this deal as COMMIT',
    });

    await gateway.updateRecord('opportunity', deal.id, { closeDate: '2026-12-28T00:00:00.000Z' });
    expect(await setForecastCategory(gateway, { recordId: deal.id, category: 'COMMIT', actor: 'workspaceMember:anish' }, NOW)).toEqual({ ok: true, recordId: deal.id, category: 'COMMIT', overridden: true });
    expect(await gateway.findRecord('opportunity', deal.id)).toMatchObject({ forecastCategory: 'COMMIT', forecastSetBy: 'workspaceMember:anish', forecastSetAt: NOW.toISOString() });

    expect(await setForecastCategory(gateway, { recordId: deal.id, category: null, actor: 'workspaceMember:gagana' }, NOW)).toEqual({ ok: true, recordId: deal.id, category: 'BEST_CASE', overridden: false });
    expect(await gateway.findRecord('opportunity', deal.id)).toMatchObject({ forecastCategory: null, forecastSetBy: 'workspaceMember:gagana' });
  });

  it('refuses CLOSED as an override and any override on a closed deal', async () => {
    const open = gateway.seed('opportunity', { stage: 'NEW' });
    const won = gateway.seed('opportunity', { stage: 'CUSTOMER', closeOutcome: 'WON' });

    expect(await setForecastCategory(gateway, { recordId: open.id, category: 'CLOSED', actor: 'a' })).toMatchObject({ ok: false, code: 'VALIDATION_FAILED' });
    expect(await setForecastCategory(gateway, { recordId: won.id, category: 'PIPELINE', actor: 'a' })).toMatchObject({ ok: false, code: 'TRANSITION_NOT_ALLOWED' });
    expect(await setForecastCategory(gateway, { recordId: 'missing', category: 'PIPELINE', actor: 'a' })).toMatchObject({ ok: false, code: 'NOT_FOUND' });
  });
});
