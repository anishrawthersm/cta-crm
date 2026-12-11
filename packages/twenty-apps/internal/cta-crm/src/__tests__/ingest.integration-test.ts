import { describe, expect, it } from 'vitest';

import { graphql, uniqueSuffix } from './twenty-test-client';

const envelope = (messageId: string, overrides: Record<string, unknown> = {}) => ({
  specversion: '1.0',
  id: crypto.randomUUID(),
  type: 'comm.message.received',
  time: '2026-12-06T04:00:00.000Z',
  data: {
    channel: 'email',
    receiptId: crypto.randomUUID(),
    messageId,
    from: { address: `buyer-${uniqueSuffix()}@example.com`, name: 'Integration Buyer' },
    subject: 'Enquiry: Curcumin 95%',
    text: 'Please quote 250 kg Curcumin 95% CIF Rotterdam',
    sentAt: '2026-12-06T04:00:00.000Z',
    ...overrides,
  },
});

const postToIngestRoute = async (body: unknown) => {
  const response = await fetch(`${process.env.TWENTY_API_URL}/s/enquiries/ingest`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.TWENTY_API_KEY}` },
    body: JSON.stringify(body),
  });

  expect(response.status).toBe(200);
  return (await response.json()) as Record<string, unknown>;
};

describe('email enquiry ingest route on a live Twenty instance', () => {
  it('records a delivered email once even when the worker redelivers it', async () => {
    const messageId = `<ingest-${uniqueSuffix()}@example.com>`;
    const event = envelope(messageId);

    const first = await postToIngestRoute(event);
    const redelivered = await postToIngestRoute(event);

    expect(first).toMatchObject({ ok: true, outcome: 'created', classification: 'ENQUIRY' });
    expect(redelivered).toMatchObject({ ok: true, outcome: 'already_ingested', enquiryId: first.enquiryId });

    const { enquiry } = await graphql<{ enquiry: { quantityKg: number; destination: string; source: string; classification: string } }>(
      `query ($id: UUID!) { enquiry(filter: { id: { eq: $id } }) { quantityKg destination source classification } }`,
      { id: first.enquiryId },
    );
    expect(enquiry).toEqual({ quantityKg: 250, destination: 'Rotterdam', source: 'EMAIL', classification: 'ENQUIRY' });
  });

  it('rejects payloads that are not email message events', async () => {
    expect(await postToIngestRoute({ type: 'crm.lead.converted', data: {} })).toMatchObject({ ok: false, code: 'VALIDATION_FAILED' });
  });
});
