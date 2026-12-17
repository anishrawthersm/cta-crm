import { describe, expect, it } from 'vitest';

import { buildDailyDigest } from '../daily-digest';
import {
  approveDocument,
  attachDocument,
  buildBuyerDocumentPacks,
  buildDocumentAlerts,
  expireDocuments,
  indiaDate,
  planDocumentExpiry,
  rejectDocument,
  shareRefusal,
  submitDocument,
} from '../product-documents';
import { InMemoryCrmGateway } from '../testing/in-memory-crm-gateway';

// 10:30 IST on 17 December 2026.
const NOW = new Date('2026-12-17T05:00:00Z');
const QA = 'workspaceMember:qa';
const SALES = 'workspaceMember:sales';

const file = (fileId: string) => [{ fileId, label: `${fileId}.pdf`, extension: 'pdf' }];

const seeded = () => {
  const gateway = new InMemoryCrmGateway();
  gateway.seed('product', { id: 'bacopa', name: 'Bacopa extract 20% bacosides', stocked: true });
  gateway.seed('product', { id: 'ashwa', name: 'Ashwagandha extract 5% withanolides', stocked: false });
  gateway.seed('product', { id: 'moringa', name: 'Moringa leaf powder', stocked: false });
  gateway.seed('quotation', { id: 'q-bacopa', name: 'Q-20261217-01', status: 'DRAFT', productId: 'bacopa' });
  gateway.seed('quotation', { id: 'q-ashwa', name: 'Q-20261217-02', status: 'SENT', productId: 'ashwa' });
  gateway.seed('serviceCase', { id: 'case-docs', name: 'Please send COA and MSDS for Bacopa', category: 'DOCUMENTATION', status: 'OPEN' });
  return gateway;
};

const draft = (gateway: InMemoryCrmGateway, fields: Record<string, unknown>) =>
  gateway.seed('productDocument', { status: 'DRAFT', audience: 'CUSTOMER_ON_REQUEST', stageVersion: 1, productId: 'bacopa', ...fields });

const approved = async (gateway: InMemoryCrmGateway, fields: Record<string, unknown>, now = NOW) => {
  const document = draft(gateway, fields);
  expect(await submitDocument(gateway, { documentId: document.id, actor: SALES }, now)).toMatchObject({ ok: true });
  expect(await approveDocument(gateway, { documentId: document.id, actor: QA }, now)).toMatchObject({ ok: true });
  return (await gateway.findRecord('productDocument', document.id))!;
};

describe('product documents: review and versions', () => {
  it('refuses to submit a COA without a lot or a file, then numbers and names the version', async () => {
    const gateway = seeded();
    const coa = draft(gateway, { documentType: 'COA' });

    const refused = await submitDocument(gateway, { documentId: coa.id, actor: SALES }, NOW);
    expect(refused).toMatchObject({ ok: false, code: 'MISSING_REQUIRED_FIELDS', message: 'Before review: a COA must name its lot or batch number; attach the file' });

    await gateway.updateRecord('productDocument', coa.id, { lotNumber: 'bcp-2412', file: file('coa-bcp-2412') });
    const submitted = await submitDocument(gateway, { documentId: coa.id, actor: SALES }, NOW);
    expect(submitted).toEqual({ ok: true, versionKey: 'bacopa:COA:BCP-2412@1', version: 1 });
    expect(gateway.all('productDocument')[0]).toMatchObject({
      name: 'Bacopa extract 20% bacosides · Certificate of analysis (per lot) bcp-2412 v1',
      status: 'IN_REVIEW',
      seriesKey: 'bacopa:COA:BCP-2412',
      submittedBy: SALES,
      stageVersion: 2,
    });
  });

  it('asks a certificate for its scheme and valid-until date, and keeps each scheme its own series', async () => {
    const gateway = seeded();
    const certificate = draft(gateway, { documentType: 'CERTIFICATE', file: file('cert') });
    expect(await submitDocument(gateway, { documentId: certificate.id, actor: SALES }, NOW)).toMatchObject({
      ok: false,
      message: 'Before review: say which certificate it is (organic, halal, kosher, GMP, FSSAI, ISO or other); a certificate needs its valid-until date',
    });

    const organic = await approved(gateway, { documentType: 'CERTIFICATE', certificateScheme: 'ORGANIC', validUntil: '2027-06-30', file: file('organic') });
    const halal = await approved(gateway, { documentType: 'CERTIFICATE', certificateScheme: 'HALAL', validUntil: '2027-03-31', file: file('halal') });

    expect([organic.status, halal.status]).toEqual(['APPROVED', 'APPROVED']);
    expect([organic.versionKey, halal.versionKey]).toEqual(['bacopa:CERTIFICATE:ORGANIC@1', 'bacopa:CERTIFICATE:HALAL@1']);
  });

  it('approving a new version supersedes the approved one of the same product, type and lot only', async () => {
    const gateway = seeded();
    const lotAv1 = await approved(gateway, { documentType: 'COA', lotNumber: 'BCP-2412', file: file('a1') });
    const lotB = await approved(gateway, { documentType: 'COA', lotNumber: 'BCP-2501', file: file('b1') });
    const lotAv2 = draft(gateway, { documentType: 'COA', lotNumber: 'BCP-2412', file: file('a2') });
    await submitDocument(gateway, { documentId: lotAv2.id, actor: SALES }, NOW);
    const result = await approveDocument(gateway, { documentId: lotAv2.id, actor: QA }, NOW);

    expect(result).toEqual({ ok: true, versionKey: 'bacopa:COA:BCP-2412@2', superseded: ['bacopa:COA:BCP-2412@1'] });
    expect(await gateway.findRecord('productDocument', lotAv1.id)).toMatchObject({ status: 'SUPERSEDED', supersededBy: 'bacopa:COA:BCP-2412@2', supersededAt: NOW.toISOString() });
    expect((await gateway.findRecord('productDocument', lotB.id))?.status).toBe('APPROVED');
    expect(await gateway.findRecord('productDocument', lotAv2.id)).toMatchObject({ status: 'APPROVED', reviewedBy: QA, reviewedAt: NOW.toISOString() });
  });

  it('will not approve an older version over a newer approved one', async () => {
    const gateway = seeded();
    const older = draft(gateway, { documentType: 'MSDS', file: file('msds-1') });
    await submitDocument(gateway, { documentId: older.id, actor: SALES }, NOW);
    await approved(gateway, { documentType: 'MSDS', file: file('msds-2') });

    expect(await approveDocument(gateway, { documentId: older.id, actor: QA }, NOW)).toMatchObject({ ok: false, code: 'TRANSITION_NOT_ALLOWED', message: 'A newer version (bacopa:MSDS:-@2) is already approved' });
  });

  it('sends a document back to draft only with a reason, and a resubmission keeps its number', async () => {
    const gateway = seeded();
    const spec = draft(gateway, { documentType: 'SPEC_SHEET', file: file('spec') });
    await submitDocument(gateway, { documentId: spec.id, actor: SALES }, NOW);

    expect(await rejectDocument(gateway, { documentId: spec.id, actor: QA })).toMatchObject({ ok: false, message: 'Say why the document goes back (reason)' });
    expect(await rejectDocument(gateway, { documentId: spec.id, actor: QA, reason: 'Heavy metals limits missing' })).toEqual({ ok: true, documentId: spec.id });
    expect(await gateway.findRecord('productDocument', spec.id)).toMatchObject({ status: 'DRAFT', statusNote: `Sent back by ${QA}: Heavy metals limits missing` });
    expect(await submitDocument(gateway, { documentId: spec.id, actor: SALES }, NOW)).toEqual({ ok: true, versionKey: 'bacopa:SPEC_SHEET:-@1', version: 1 });
  });

  it('refuses to approve a document whose valid-until day has passed', async () => {
    const gateway = seeded();
    const tds = draft(gateway, { documentType: 'TDS', file: file('tds'), validUntil: '2026-12-20' });
    await submitDocument(gateway, { documentId: tds.id, actor: SALES }, NOW);

    expect(await approveDocument(gateway, { documentId: tds.id, actor: QA }, new Date('2026-12-21T05:00:00Z'))).toMatchObject({
      ok: false,
      message: 'Cannot approve: its valid-until date 2026-12-20 has already passed',
    });
  });
});

describe('product documents: what may go to a buyer', () => {
  it('gives a plain reason for every document that cannot be attached', async () => {
    const gateway = seeded();
    const today = indiaDate(NOW);
    const base = { id: 'd', name: 'Bacopa MSDS v3', documentType: 'MSDS', productId: 'bacopa', audience: 'CUSTOMER_ON_REQUEST', file: file('m') };

    expect(shareRefusal({ ...base, status: 'DRAFT' }, today)).toBe('Bacopa MSDS v3 is not reviewed yet (status DRAFT); it must be approved first');
    expect(shareRefusal({ ...base, status: 'IN_REVIEW' }, today)).toBe('Bacopa MSDS v3 is not reviewed yet (status IN_REVIEW); it must be approved first');
    expect(shareRefusal({ ...base, status: 'SUPERSEDED', supersededBy: 'bacopa:MSDS:-@4' }, today)).toBe('Bacopa MSDS v3 was replaced by bacopa:MSDS:-@4; use the current version');
    expect(shareRefusal({ ...base, status: 'EXPIRED', validUntil: '2026-12-01' }, today)).toBe('Bacopa MSDS v3 expired after 2026-12-01');
    // Status set to APPROVED by hand, without the review.
    expect(shareRefusal({ ...base, status: 'APPROVED' }, today)).toBe('Bacopa MSDS v3 was changed after review or never reviewed; submit it as a new version');

    const msds = await approved(gateway, { documentType: 'MSDS', file: file('msds'), validUntil: '2027-12-31' });
    expect(shareRefusal(msds, today)).toBeUndefined();
    expect(shareRefusal({ ...msds, file: file('swapped') }, today)).toMatch(/changed after review/);
    expect(shareRefusal({ ...msds, validUntil: '2028-12-31' }, today)).toMatch(/changed after review/);

    const internal = await approved(gateway, { documentType: 'OTHER', name: 'Bacopa process flow', audience: 'INTERNAL', file: file('flow') });
    expect(shareRefusal(internal, today)).toBe('Bacopa process flow is for internal use only');
  });

  it('counts validity to the end of the valid-until day in India', async () => {
    const gateway = seeded();
    const coa = await approved(gateway, { documentType: 'COA', lotNumber: 'BCP-2412', file: file('coa'), validUntil: '2026-12-31' });

    // 23:59 IST on 31 December, then 00:01 IST on 1 January.
    expect(shareRefusal(coa, indiaDate(new Date('2026-12-31T18:29:00Z')))).toBeUndefined();
    expect(shareRefusal(coa, indiaDate(new Date('2026-12-31T18:31:00Z')))).toBe(`${String(coa.name)} expired after 2026-12-31`);
  });

  it('links an approved document to a quotation once and refuses unreviewed, expired or wrong-product ones', async () => {
    const gateway = seeded();
    const coa = await approved(gateway, { documentType: 'COA', lotNumber: 'BCP-2412', file: file('coa'), validUntil: '2027-12-31' });

    const linked = await attachDocument(gateway, { documentId: coa.id, quotationId: 'q-bacopa', actor: SALES }, NOW);
    expect(linked).toMatchObject({ ok: true, outcome: 'linked', linkKey: `bacopa:COA:BCP-2412@1:quotation:q-bacopa` });
    expect(await attachDocument(gateway, { documentId: coa.id, quotationId: 'q-bacopa', actor: SALES }, NOW)).toMatchObject({ ok: true, outcome: 'already_linked' });
    expect(gateway.all('productDocumentLink')).toHaveLength(1);
    expect(gateway.all('productDocumentLink')[0]).toMatchObject({ documentId: coa.id, quotationId: 'q-bacopa', documentVersionKey: 'bacopa:COA:BCP-2412@1', linkedBy: SALES, linkedAt: NOW.toISOString() });

    expect(await attachDocument(gateway, { documentId: coa.id, quotationId: 'q-ashwa', actor: SALES }, NOW)).toMatchObject({ ok: false, code: 'VALIDATION_FAILED', message: `${String(coa.name)} is for a different product than quotation Q-20261217-02` });

    const unreviewed = draft(gateway, { documentType: 'MSDS', name: 'Bacopa MSDS draft', file: file('msds') });
    expect(await attachDocument(gateway, { documentId: unreviewed.id, quotationId: 'q-bacopa', actor: SALES }, NOW)).toMatchObject({ ok: false, message: 'Bacopa MSDS draft is not reviewed yet (status DRAFT); it must be approved first' });

    expect(await attachDocument(gateway, { documentId: coa.id, quotationId: 'q-bacopa', actor: SALES }, new Date('2028-01-02T05:00:00Z'))).toMatchObject({ ok: false, message: `${String(coa.name)} expired after 2027-12-31` });
    expect(gateway.all('productDocumentLink')).toHaveLength(1);
  });

  it('links a document to a service case and needs exactly one target', async () => {
    const gateway = seeded();
    const msds = await approved(gateway, { documentType: 'MSDS', file: file('msds') });

    expect(await attachDocument(gateway, { documentId: msds.id, serviceCaseId: 'case-docs', actor: SALES }, NOW)).toMatchObject({ ok: true, outcome: 'linked' });
    expect(gateway.all('productDocumentLink')[0]).toMatchObject({ serviceCaseId: 'case-docs', name: `${String(msds.name)} → Please send COA and MSDS for Bacopa` });
    expect(await attachDocument(gateway, { documentId: msds.id, actor: SALES }, NOW)).toMatchObject({ ok: false, message: 'Give either quotationId or serviceCaseId' });
    expect(await attachDocument(gateway, { documentId: msds.id, quotationId: 'q-bacopa', serviceCaseId: 'case-docs', actor: SALES }, NOW)).toMatchObject({ ok: false });
  });

  it('lists per product the current approved customer-facing documents and the essentials still missing', async () => {
    const gateway = seeded();
    await approved(gateway, { documentType: 'COA', lotNumber: 'BCP-2412', file: file('coa-1') });
    const replaced = await approved(gateway, { documentType: 'MSDS', file: file('msds-1') });
    await approved(gateway, { documentType: 'MSDS', file: file('msds-2'), audience: 'PUBLIC' });
    await approved(gateway, { documentType: 'SPEC_SHEET', file: file('spec'), audience: 'INTERNAL' });
    draft(gateway, { documentType: 'COA', lotNumber: 'ASH-2411', productId: 'ashwa', file: file('ash') });

    const packs = buildBuyerDocumentPacks(gateway.all('product'), gateway.all('productDocument'), NOW);
    const bacopa = packs.find((pack) => pack.productId === 'bacopa');
    expect(bacopa?.documents.map((document) => `${document.type} ${document.lotNumber ?? ''} v${document.version} ${document.audience}`)).toEqual([
      'COA BCP-2412 v1 CUSTOMER_ON_REQUEST',
      'MSDS  v2 PUBLIC',
    ]);
    expect(bacopa?.documents.some((document) => document.documentId === replaced.id)).toBe(false);
    expect(bacopa?.missing).toEqual([]);
    expect(packs.find((pack) => pack.productId === 'ashwa')).toMatchObject({ documents: [], missing: ['COA', 'MSDS'] });
  });
});

describe('product documents: expiry and the daily digest', () => {
  it('marks reviewed documents expired after their valid-until day and leaves drafts and superseded ones alone', async () => {
    const gateway = seeded();
    const later = new Date('2027-01-05T05:00:00Z');
    const coa = await approved(gateway, { documentType: 'COA', lotNumber: 'BCP-2412', file: file('coa'), validUntil: '2027-01-04' });
    const stillValid = await approved(gateway, { documentType: 'MSDS', file: file('msds'), validUntil: '2027-01-05' });
    const inReview = draft(gateway, { documentType: 'TDS', file: file('tds'), validUntil: '2026-12-31' });
    await submitDocument(gateway, { documentId: inReview.id, actor: SALES }, NOW);
    const oldDraft = draft(gateway, { documentType: 'SPEC_SHEET', validUntil: '2026-12-31' });
    gateway.seed('productDocument', { documentType: 'MSDS', status: 'SUPERSEDED', validUntil: '2026-06-30', productId: 'bacopa' });

    expect(planDocumentExpiry(gateway.all('productDocument'), later).map((document) => document.id).sort()).toEqual([coa.id, inReview.id].sort());
    const result = await expireDocuments(gateway, later);

    expect(result).toMatchObject({ ok: true, checkedOn: '2027-01-05' });
    expect(result.expired.map((item) => item.validUntil).sort()).toEqual(['2026-12-31', '2027-01-04']);
    expect(await gateway.findRecord('productDocument', coa.id)).toMatchObject({ status: 'EXPIRED', statusNote: 'Expired: valid until 2027-01-04' });
    expect((await gateway.findRecord('productDocument', stillValid.id))?.status).toBe('APPROVED');
    expect((await gateway.findRecord('productDocument', oldDraft.id))?.status).toBe('DRAFT');
    expect(gateway.all('productDocument').filter((document) => document.status === 'SUPERSEDED')).toHaveLength(1);
  });

  it('lists documents expiring within 30 days and stocked or quoted products without a COA or MSDS', async () => {
    const gateway = seeded();
    await approved(gateway, { documentType: 'COA', lotNumber: 'BCP-2412', file: file('coa'), validUntil: '2027-01-10' });
    await approved(gateway, { documentType: 'CERTIFICATE', certificateScheme: 'HALAL', file: file('halal'), validUntil: '2027-03-31' });
    await approved(gateway, { documentType: 'MSDS', productId: 'ashwa', file: file('ash-msds'), validUntil: '2026-12-20' });

    const alerts = buildDocumentAlerts(gateway.all('product'), gateway.all('productDocument'), gateway.all('quotation'), NOW);
    expect(alerts.expiringSoon.map((item) => `${item.product} · ${item.validUntil} · ${item.daysLeft}`)).toEqual([
      'Ashwagandha extract 5% withanolides · 2026-12-20 · 3',
      'Bacopa extract 20% bacosides · 2027-01-10 · 24',
    ]);
    // Moringa is neither stocked nor on an open quotation, so it is not listed.
    expect(alerts.productsMissing).toEqual([
      { product: 'Ashwagandha extract 5% withanolides', missing: ['COA'] },
      { product: 'Bacopa extract 20% bacosides', missing: ['MSDS'] },
    ]);

    const digest = buildDailyDigest({ now: NOW, newEnquiries: [], sentQuotations: [], draftQuotations: [], documentAlerts: alerts });
    expect(digest.counts).toMatchObject({ expiringDocuments: 2, productsMissingDocuments: 2 });
    expect(digest.markdown).toContain('## Product documents expiring in the next 30 days (2)\n- Ashwagandha extract 5% withanolides · Safety data sheet (MSDS) v1 · valid until 2026-12-20 (3 d)');
    expect(digest.markdown).toContain('## Products with no COA or MSDS a buyer can receive (2)\n- Ashwagandha extract 5% withanolides · missing COA\n- Bacopa extract 20% bacosides · missing MSDS');
  });
});
