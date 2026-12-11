import { describe, expect, it } from 'vitest';

import { graphql, runDeployedFunction, setApplicationVariable, uniqueSuffix } from './twenty-test-client';

type CommandResult = { ok: boolean; code?: string } & Record<string, unknown>;

const createEnquiry = async (name: string, buyerId?: string) => {
  const data = await graphql<{ createEnquiry: { id: string; stageVersion: number } }>(
    `mutation ($data: EnquiryCreateInput!) { createEnquiry(data: $data) { id stageVersion } }`,
    { data: { name, status: 'QUALIFIED', quantity: 500, quantityUnit: 'KG', quantityKg: 500, source: 'INDIAMART', ...(buyerId ? { buyerId } : {}) } },
  );

  return data.createEnquiry;
};

const createCompany = async (name: string, extra: Record<string, unknown> = {}) => {
  const data = await graphql<{ createCompany: { id: string } }>(
    `mutation ($data: CompanyCreateInput!) { createCompany(data: $data) { id } }`,
    { data: { name, ...extra } },
  );

  return data.createCompany.id;
};

const opportunitiesForEnquiry = async (enquiryId: string) => {
  const data = await graphql<{ opportunities: { edges: { node: { id: string } }[] } }>(
    `query ($key: String!) { opportunities(filter: { sourceEnquiryKey: { eq: $key } }) { edges { node { id } } } }`,
    { key: enquiryId },
  );

  return data.opportunities.edges.map((edge) => edge.node.id);
};

describe('CTA CRM commands on a live Twenty instance', () => {
  // Runs first: later tests send quotations directly, which needs a raised threshold.
  it('blocks a direct send at the default approval threshold and allows it once the threshold is raised', async () => {
    const { createQuotation } = await graphql<{ createQuotation: { id: string } }>(
      `mutation ($data: QuotationCreateInput!) { createQuotation(data: $data) { id } }`,
      { data: { name: `Q-TH-${uniqueSuffix()}`, quantityKg: 500, incoterm: 'CIF', validUntil: '2027-03-31', paymentTerms: 'LC at sight', pricePerKg: { amountMicros: 40_000_000, currencyCode: 'USD' } } },
    );

    expect(await runDeployedFunction('transition-quotation', { recordId: createQuotation.id, toStage: 'SENT', expectedVersion: 1 })).toMatchObject({
      ok: false,
      details: { missingFields: ['approval (every quote needs approval until a threshold is set)'] },
    });

    await setApplicationVariable('CTA_QUOTE_APPROVAL_THRESHOLD_INR', '100000000');
    await setApplicationVariable('CTA_FX_RATES_TO_INR', '{"USD": 84}');

    expect(await runDeployedFunction('transition-quotation', { recordId: createQuotation.id, toStage: 'SENT', expectedVersion: 1 })).toMatchObject({ ok: true });
  });

  it('converts an enquiry exactly once, even when repeated and raced', async () => {
    const suffix = uniqueSuffix();
    const enquiry = await createEnquiry(`Ashwagandha 5% ${suffix}`);
    const payload = {
      enquiryId: enquiry.id,
      expectedVersion: enquiry.stageVersion,
      newBuyer: { name: `Integration Buyer ${suffix}` },
      newContact: { firstName: 'Test', lastName: suffix, email: `buyer-${suffix}@example.com` },
    };

    const [first, second] = await Promise.all([
      runDeployedFunction<CommandResult>('convert-enquiry', payload),
      runDeployedFunction<CommandResult>('convert-enquiry', payload),
    ]);
    const third = await runDeployedFunction<CommandResult>('convert-enquiry', payload);

    expect([first, second, third].every((result) => result.ok)).toBe(true);
    expect(third.alreadyConverted).toBe(true);
    expect(await opportunitiesForEnquiry(enquiry.id)).toHaveLength(1);

    const { enquiry: stored } = await graphql<{ enquiry: { status: string; opportunityId: string; buyerId: string } }>(
      `query ($id: UUID!) { enquiry(filter: { id: { eq: $id } }) { status opportunityId buyerId } }`,
      { id: enquiry.id },
    );

    expect(stored.status).toBe('CONVERTED');
    expect(stored.opportunityId).toBe(third.opportunityId);

    const { stageTransitions } = await graphql<{ stageTransitions: { edges: unknown[] } }>(
      `query ($id: String!) { stageTransitions(filter: { recordId: { eq: $id }, toStage: { eq: "CONVERTED" } }) { edges { node { id } } } }`,
      { id: enquiry.id },
    );

    expect(stageTransitions.edges).toHaveLength(1);
  });

  it('sends a quotation only when complete and rejects a stale version', async () => {
    const { createQuotation } = await graphql<{ createQuotation: { id: string; stageVersion: number } }>(
      `mutation ($data: QuotationCreateInput!) { createQuotation(data: $data) { id stageVersion } }`,
      { data: { name: `Q-${uniqueSuffix()}`, quantityKg: 500, incoterm: 'CIF' } },
    );

    const incomplete = await runDeployedFunction<CommandResult>('transition-quotation', {
      recordId: createQuotation.id,
      toStage: 'SENT',
      expectedVersion: 1,
    });
    expect(incomplete).toMatchObject({ ok: false, code: 'MISSING_REQUIRED_FIELDS' });

    const sent = await runDeployedFunction<CommandResult>('transition-quotation', {
      recordId: createQuotation.id,
      toStage: 'SENT',
      expectedVersion: 1,
      fields: {
        pricePerKg: { amountMicros: 42_500_000, currencyCode: 'USD' },
        validUntil: '2027-01-31',
        paymentTerms: '50% advance',
      },
    });
    expect(sent).toMatchObject({ ok: true, version: 2, toStage: 'SENT' });

    const stale = await runDeployedFunction<CommandResult>('transition-quotation', {
      recordId: createQuotation.id,
      toStage: 'WON',
      expectedVersion: 1,
    });
    expect(stale).toMatchObject({ ok: false, code: 'VERSION_CONFLICT' });
  });

  it('merges duplicate companies, relinks enquiries and writes a merge audit', async () => {
    const suffix = uniqueSuffix();
    const survivorId = await createCompany(`Merge Survivor ${suffix}`);
    const duplicateId = await createCompany(`Merge Duplicate ${suffix}`, { gstin: '29ABCDE1234F1Z5' });
    const enquiry = await createEnquiry(`Tulsi ${suffix}`, duplicateId);

    const result = await runDeployedFunction<CommandResult>('merge-records', {
      objectName: 'company',
      recordIds: [survivorId, duplicateId],
      survivorId,
      reason: 'integration test',
    });

    expect(result).toMatchObject({ ok: true, survivorId });

    const { enquiry: relinked } = await graphql<{ enquiry: { buyerId: string } }>(
      `query ($id: UUID!) { enquiry(filter: { id: { eq: $id } }) { buyerId } }`,
      { id: enquiry.id },
    );
    expect(relinked.buyerId).toBe(survivorId);

    const { mergeAudit } = await graphql<{ mergeAudit: { survivorId: string; preservedIdentifiers: { gstin: string | null }[] } }>(
      `query ($id: UUID!) { mergeAudit(filter: { id: { eq: $id } }) { survivorId preservedIdentifiers } }`,
      { id: result.mergeAuditId },
    );
    expect(mergeAudit.survivorId).toBe(survivorId);
    expect(mergeAudit.preservedIdentifiers.map((identifier) => identifier.gstin)).toContain('29ABCDE1234F1Z5');
  });

  it('accepts commands over the authenticated HTTP route', async () => {
    const enquiry = await createEnquiry(`Route check ${uniqueSuffix()}`);
    const response = await fetch(`${process.env.TWENTY_API_URL}/s/enquiries/transition`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.TWENTY_API_KEY}` },
      body: JSON.stringify({ recordId: enquiry.id, toStage: 'DISQUALIFIED', expectedVersion: enquiry.stageVersion, reason: 'test' }),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, fromStage: 'QUALIFIED', toStage: 'DISQUALIFIED' });
  });

  it('ranks sent quotations for follow-up and writes the score', async () => {
    const buyerId = await createCompany(`Tier A Buyer ${uniqueSuffix()}`, { tier: 'A' });
    const enquiry = await createEnquiry(`Follow-up ${uniqueSuffix()}`, buyerId);
    const { createQuotation } = await graphql<{ createQuotation: { id: string } }>(
      `mutation ($data: QuotationCreateInput!) { createQuotation(data: $data) { id } }`,
      { data: { name: `Q-FU-${uniqueSuffix()}`, enquiryId: enquiry.id, quantityKg: 500, incoterm: 'FOB', validUntil: '2027-03-31', paymentTerms: 'LC at sight', pricePerKg: { amountMicros: 40_000_000, currencyCode: 'USD' } } },
    );
    await runDeployedFunction('transition-quotation', { recordId: createQuotation.id, toStage: 'SENT', expectedVersion: 1 });

    const result = await runDeployedFunction<{ ok: boolean; ranked: { quotationId: string; reason: string }[] }>('rank-follow-ups', { fxRatesToInr: { USD: 84 } });
    const { quotation } = await graphql<{ quotation: { followUpScore: number; followUpReason: string } }>(
      `query ($id: UUID!) { quotation(filter: { id: { eq: $id } }) { followUpScore followUpReason } }`,
      { id: createQuotation.id },
    );

    expect(result.ok).toBe(true);
    expect(quotation.followUpScore).toBeGreaterThan(0);
    expect(quotation.followUpReason).toContain('tier A');
  });

  it('drafts a quotation from supplier quotes and stores it only as DRAFT', async () => {
    const suffix = uniqueSuffix();
    const { createProduct } = await graphql<{ createProduct: { id: string } }>(
      `mutation ($data: ProductCreateInput!) { createProduct(data: $data) { id } }`,
      { data: { name: `Moringa leaf powder ${suffix}`, standardMoqKg: 100 } },
    );
    await graphql(`mutation ($data: SupplierQuoteCreateInput!) { createSupplierQuote(data: $data) { id } }`, {
      data: { name: `SQ-${suffix}`, productId: createProduct.id, pricePerKg: { amountMicros: 300_000_000, currencyCode: 'INR' }, quotedOn: new Date().toISOString().slice(0, 10) },
    });
    const enquiry = await createEnquiry(`Moringa ${suffix}`);
    await graphql(`mutation ($id: UUID!, $data: EnquiryUpdateInput!) { updateEnquiry(id: $id, data: $data) { id } }`, {
      id: enquiry.id,
      data: { productId: createProduct.id, destination: 'Dubai' },
    });

    const result = await runDeployedFunction<CommandResult & { quotationId: string }>('draft-quotation', { enquiryId: enquiry.id, incoterm: 'FOB' });
    const { quotation } = await graphql<{ quotation: { status: string; pricePerKg: { amountMicros: number }; moqKg: number; draftBasis: string } }>(
      `query ($id: UUID!) { quotation(filter: { id: { eq: $id } }) { status pricePerKg { amountMicros } moqKg draftBasis } }`,
      { id: result.quotationId },
    );

    expect(result.ok).toBe(true);
    expect(quotation).toMatchObject({ status: 'DRAFT', moqKg: 100 });
    expect(Number(quotation.pricePerKg.amountMicros)).toBe(345_000_000);
    expect(quotation.draftBasis).toContain('margin 15%');
  });

  it('writes one daily digest note per day and refreshes it on re-run', async () => {
    const first = await runDeployedFunction<{ ok: boolean; noteId: string }>('daily-digest', {});
    const second = await runDeployedFunction<{ ok: boolean; noteId: string }>('daily-digest', {});
    const { note } = await graphql<{ note: { title: string; bodyV2: { markdown: string } } }>(
      `query ($id: UUID!) { note(filter: { id: { eq: $id } }) { title bodyV2 { markdown } } }`,
      { id: first.noteId },
    );

    expect(second.noteId).toBe(first.noteId);
    expect(note.title).toMatch(/^CTA daily digest \d{4}-\d{2}-\d{2}$/);
    expect(note.bodyV2.markdown).toContain('## Escalations for Anish');
    expect(note.bodyV2.markdown).toContain('## Follow up today');
  });

  it('lets a purchase agent record a supplier quote once over HTTP', async () => {
    const suffix = uniqueSuffix();
    const body = {
      sourceReference: `extract-purchase-agent:it:${suffix}`,
      supplierName: `Integration Supplier ${suffix}`,
      productName: `Bacopa extract 20% ${suffix}`,
      price: 2100,
      currency: 'INR',
      quantity: 500,
      quantityUnit: 'kg',
      quotedOn: '2026-12-05',
      agent: 'extract-purchase-agent',
    };
    const post = async () => {
      const response = await fetch(`${process.env.TWENTY_API_URL}/s/supplier-quotes`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.TWENTY_API_KEY}` },
        body: JSON.stringify(body),
      });
      return (await response.json()) as CommandResult & { supplierQuoteId: string };
    };

    const first = await post();
    const retry = await post();
    const { supplierQuotes } = await graphql<{ supplierQuotes: { edges: { node: { pricePerKg: { amountMicros: number }; quantityKg: number } }[] } }>(
      `query ($ref: String!) { supplierQuotes(filter: { sourceReference: { eq: $ref } }) { edges { node { pricePerKg { amountMicros } quantityKg } } } }`,
      { ref: body.sourceReference },
    );

    expect(first).toMatchObject({ ok: true, outcome: 'created' });
    expect(retry).toMatchObject({ ok: true, outcome: 'already_recorded', supplierQuoteId: first.supplierQuoteId });
    expect(supplierQuotes.edges).toHaveLength(1);
    expect(Number(supplierQuotes.edges[0]?.node.pricePerKg.amountMicros)).toBe(2_100_000_000);
  });

  it('submits a quotation for approval, refuses self-approval and freezes terms on win', async () => {
    const { createQuotation } = await graphql<{ createQuotation: { id: string } }>(
      `mutation ($data: QuotationCreateInput!) { createQuotation(data: $data) { id } }`,
      { data: { name: `Q-AP-${uniqueSuffix()}`, quantityKg: 500, incoterm: 'CIF', incotermPlace: 'Hamburg', validUntil: '2027-03-31', paymentTerms: 'LC at sight', pricePerKg: { amountMicros: 42_500_000, currencyCode: 'USD' } } },
    );
    const id = createQuotation.id;

    expect(await runDeployedFunction('transition-quotation', { recordId: id, toStage: 'PENDING_APPROVAL', expectedVersion: 1 })).toMatchObject({ ok: true });
    // The test token is one user, so approving their own submission must be refused.
    expect(await runDeployedFunction('transition-quotation', { recordId: id, toStage: 'APPROVED', expectedVersion: 2 })).toMatchObject({ ok: false, code: 'MISSING_REQUIRED_FIELDS' });
    expect(await runDeployedFunction('transition-quotation', { recordId: id, toStage: 'DRAFT', expectedVersion: 2, reason: 'send directly' })).toMatchObject({ ok: true });
    expect(await runDeployedFunction('transition-quotation', { recordId: id, toStage: 'SENT', expectedVersion: 3 })).toMatchObject({ ok: true });
    expect(await runDeployedFunction('transition-quotation', { recordId: id, toStage: 'WON', expectedVersion: 4 })).toMatchObject({
      ok: true,
      orderRequest: { ok: true, outcome: 'created', requestKey: `quotation:${id}:rev:1` },
    });
    expect(await runDeployedFunction('request-order', { quotationId: id })).toMatchObject({ ok: true, outcome: 'already_requested' });
    const { orderRequests } = await graphql<{ orderRequests: { edges: { node: { status: string; payload: { lines: { quantityKg: number }[] } } }[] } }>(
      `query ($key: String!) { orderRequests(filter: { requestKey: { eq: $key } }) { edges { node { status payload } } } }`,
      { key: `quotation:${id}:rev:1` },
    );
    expect(orderRequests.edges).toHaveLength(1);
    expect(orderRequests.edges[0]?.node).toMatchObject({ status: 'PENDING', payload: { lines: [{ quantityKg: 500 }] } });

    const { quotation } = await graphql<{ quotation: { acceptedTerms: { incotermPlace: string }; acceptedTermsHash: string } }>(
      `query ($id: UUID!) { quotation(filter: { id: { eq: $id } }) { acceptedTerms acceptedTermsHash } }`,
      { id },
    );
    expect(quotation.acceptedTerms.incotermPlace).toBe('Hamburg');
    expect(quotation.acceptedTermsHash).toMatch(/^[0-9a-f]{64}$/);
  });
  it('takes an email from the intake queue through to a closed case', async () => {
    const caseKey = `<case-${uniqueSuffix()}@example.com>`;
    const opened = await runDeployedFunction('open-case', { caseKey, subject: 'COA missing for lot 42', customerEmail: `unknown-${uniqueSuffix()}@example.com`, category: 'DOCUMENTATION' });
    expect(opened).toMatchObject({ ok: true, outcome: 'opened', queue: 'INTAKE' });
    expect(await runDeployedFunction('open-case', { caseKey, subject: 'COA missing for lot 42' })).toMatchObject({ ok: true, outcome: 'already_open' });

    const recordId = (opened as { caseId: string }).caseId;
    expect(await runDeployedFunction('transition-case', { recordId, toStage: 'OPEN', expectedVersion: 1, fields: { assignedTo: 'service-desk' } })).toMatchObject({ ok: true });
    expect(await runDeployedFunction('transition-case', { recordId, toStage: 'WAITING_ON_CUSTOMER', expectedVersion: 2 })).toMatchObject({ ok: true });
    expect(await runDeployedFunction('transition-case', { recordId, toStage: 'RESOLVED', expectedVersion: 3, fields: { resolutionCode: 'ANSWERED' } })).toMatchObject({ ok: true });
    expect(await runDeployedFunction('transition-case', { recordId, toStage: 'CLOSED', expectedVersion: 4 })).toMatchObject({ ok: true });
    expect(await runDeployedFunction('check-case-slas', {})).toMatchObject({ ok: true });

    const { serviceCase } = await graphql<{ serviceCase: { status: string; firstRespondedAt: string | null; slaPausedAt: string | null } }>(
      `query ($id: UUID!) { serviceCase(filter: { id: { eq: $id } }) { status firstRespondedAt slaPausedAt } }`,
      { id: recordId },
    );
    expect(serviceCase).toMatchObject({ status: 'CLOSED', slaPausedAt: null });
    expect(serviceCase.firstRespondedAt).not.toBeNull();
  });
  it('publishes a sequence, enrolls a contact once and exports pending orders as CSV', async () => {
    const key = `seq-${uniqueSuffix()}`;
    const { createSequence } = await graphql<{ createSequence: { id: string } }>(
      `mutation ($data: SequenceCreateInput!) { createSequence(data: $data) { id } }`,
      { data: { name: 'Integration outreach', sequenceKey: key, version: 1, versionKey: `${key}@1`, status: 'DRAFT', steps: [{ id: 'call', type: 'task', title: 'Call the buyer' }] } },
    );
    const { createPerson } = await graphql<{ createPerson: { id: string } }>(
      `mutation ($data: PersonCreateInput!) { createPerson(data: $data) { id } }`,
      { data: { name: { firstName: 'Seq', lastName: key }, emails: { primaryEmail: `${key}@example.com` } } },
    );

    expect(await runDeployedFunction('manage-sequence', { action: 'publish', sequenceId: createSequence.id })).toMatchObject({ ok: true, versionKey: `${key}@1` });
    expect(await runDeployedFunction('manage-sequence', { action: 'enroll', versionKey: `${key}@1`, personId: createPerson.id })).toMatchObject({ ok: true, outcome: 'enrolled' });
    expect(await runDeployedFunction('manage-sequence', { action: 'enroll', versionKey: `${key}@1`, personId: createPerson.id })).toMatchObject({ ok: true, outcome: 'already_enrolled' });
    expect(await runDeployedFunction('advance-sequences', {})).toMatchObject({ ok: true });

    const exported = (await runDeployedFunction('export-order-requests', {})) as { ok: boolean; body: string };
    expect(exported.ok).toBe(true);
    expect(exported.body).toContain('request_key,quotation_id');
  });
});
