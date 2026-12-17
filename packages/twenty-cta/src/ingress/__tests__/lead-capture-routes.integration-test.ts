import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import { parseEventEnvelope } from '../../contracts/event-envelope.js';
import { checkContactEligibility, recordConsentEvent } from '../../domain/consent/consent-ledger.js';
import { startTestIngress, type TestIngress } from '../../testing/start-test-ingress.js';
import { createTestPool, resetTestDatabase, WORKSPACE_A, WORKSPACE_B } from '../../testing/test-database.js';

const pool = createTestPool();
const TOKEN = 'z'.repeat(40);
const SITE = 'https://www.example.test';
const ON = {
  CTA_WEB_ENQUIRY_ENABLED: 'true',
  CTA_API_ENQUIRY_ENABLED: 'true',
  CTA_WEB_ENQUIRY_WORKSPACE_ID: WORKSPACE_A,
  CTA_WEB_ENQUIRY_ALLOWED_ORIGINS: SITE,
  CTA_WEB_ENQUIRY_CONSENT_TEXT_VERSION: 'form-text-v1',
  CTA_INTERNAL_API_TOKEN: TOKEN,
};
const FORM = {
  name: 'Mira Example',
  company: 'Example Foods GmbH',
  email: 'buyer@example.test',
  country: 'Germany',
  product: 'Ashwagandha extract 5%',
  quantity: '500 kg',
  message: 'We need a quotation, CIF Hamburg.',
  page_url: `${SITE}/extracts/ashwagandha?utm_source=expo&utm_medium=qr&utm_campaign=fair-2027`,
};
let ingress: TestIngress;

const start = async (environment: Record<string, string | undefined>) => {
  ingress = await startTestIngress(pool, environment);
};
const post = (body: unknown, headers: Record<string, string> = {}) =>
  fetch(`${ingress.baseUrl}/public/enquiries`, { method: 'POST', headers: { 'content-type': 'application/json', origin: SITE, ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
const postApi = (body: unknown, { token = TOKEN, workspace = WORKSPACE_B } = {}) =>
  fetch(`${ingress.baseUrl}/internal/v1/enquiries`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, 'x-cta-workspace-id': workspace }, body: JSON.stringify(body) });
const leadEvents = async (workspaceId: string) =>
  (await pool.query<{ envelope: unknown }>("SELECT envelope FROM cta.outbox_event WHERE workspace_id = $1 ORDER BY created_at", [workspaceId])).rows.map((row) => parseEventEnvelope(row.envelope));
const decisions = async (workspaceId: string) =>
  (await pool.query<{ outcome: string; reason_code: string }>('SELECT outcome, reason_code FROM cta.lead_submission WHERE workspace_id = $1 ORDER BY created_at', [workspaceId])).rows.map((row) => `${row.outcome}:${row.reason_code}`);

describe('web and API enquiry capture', () => {
  beforeEach(() => resetTestDatabase(pool));
  afterEach(() => ingress.close());
  afterAll(() => pool.end());

  it('is switched off unless the setting turns it on', async () => {
    await start({ ...ON, CTA_WEB_ENQUIRY_ENABLED: undefined, CTA_API_ENQUIRY_ENABLED: 'false' });
    const response = await post(FORM);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ status: 'refused', code: 'DISABLED' });
    expect(await (await postApi(FORM)).json()).toMatchObject({ code: 'DISABLED' });
    expect(await decisions(WORKSPACE_A)).toEqual([]);
  });

  it('accepts a form post once, with attribution and consent, and answers a repeat as a duplicate', async () => {
    await start(ON);
    const first = await post({ ...FORM, consent: true });
    expect(first.status).toBe(202);
    expect(first.headers.get('access-control-allow-origin')).toBe(SITE);
    const accepted = (await first.json()) as { submissionId: string };
    expect(accepted).toMatchObject({ status: 'accepted', code: 'ACCEPTED' });

    const repeat = await post({ ...FORM, consent: true });
    expect(repeat.status).toBe(200);
    expect(await repeat.json()).toEqual({ status: 'duplicate', code: 'DUPLICATE', submissionId: accepted.submissionId });

    const events = await leadEvents(WORKSPACE_A);
    expect(events.map((event) => event.type)).toEqual(['crm.lead.captured', 'comm.consent.changed']);
    expect(events[0]).toMatchObject({
      id: accepted.submissionId,
      data: {
        channel: 'website',
        contact: { name: 'Mira Example', email: 'buyer@example.test', country: 'Germany' },
        enquiry: { product: 'Ashwagandha extract 5%', quantity: '500 kg' },
        attribution: { utmSource: 'expo', utmMedium: 'qr', utmCampaign: 'fair-2027', pageUrl: `${SITE}/extracts/ashwagandha`, referrerUrl: null },
        consent: { given: true, textVersion: 'form-text-v1' },
      },
    });

    // The consent event lands in the existing ledger once the worker relays it.
    await recordConsentEvent(pool, events[1] as never);
    const eligibility = await checkContactEligibility(pool, WORKSPACE_A, { contactPoint: { channel: 'email', email: 'buyer@example.test' }, purpose: 'marketing' });
    expect(eligibility.decision).toBe('allow');
    expect(await decisions(WORKSPACE_A)).toEqual(['accepted:ACCEPTED', 'duplicate:DUPLICATE']);
  });

  it('records no consent when the box is left empty', async () => {
    await start(ON);
    expect((await post(FORM)).status).toBe(202);
    expect((await leadEvents(WORKSPACE_A)).map((event) => event.type)).toEqual(['crm.lead.captured']);
  });

  it('refuses spam, foreign origins, unreadable bodies and oversized posts with a reason, and creates nothing', async () => {
    await start({ ...ON, CTA_WEB_ENQUIRY_MAX_BODY_BYTES: '2048' });
    const spam = await post({ ...FORM, website: 'http://spam.test' });
    expect([spam.status, await spam.json()]).toEqual([422, { status: 'refused', code: 'SPAM_HONEYPOT' }]);
    expect(await (await post(FORM, { origin: 'https://elsewhere.test' })).json()).toMatchObject({ code: 'ORIGIN_NOT_ALLOWED' });
    const invalid = await post({ name: 'X', email: 'nope' });
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({ code: 'INVALID_BODY', detail: expect.arrayContaining([expect.stringMatching(/^email:/)]) });
    expect((await post({ ...FORM, message: 'x'.repeat(4000) })).status).toBe(413);

    expect(await leadEvents(WORKSPACE_A)).toEqual([]);
    expect(await decisions(WORKSPACE_A)).toEqual(['refused:SPAM_HONEYPOT', 'refused:ORIGIN_NOT_ALLOWED', 'refused:INVALID_BODY', 'refused:BODY_TOO_LARGE']);
  });

  it('rate limits per address and per email, stored in Postgres', async () => {
    await start({ ...ON, CTA_WEB_ENQUIRY_MAX_PER_IP_PER_HOUR: '2', CTA_WEB_ENQUIRY_MAX_PER_EMAIL_PER_DAY: '10' });
    expect((await post({ ...FORM, quantity: '1 MT' })).status).toBe(202);
    expect((await post({ ...FORM, quantity: '2 MT' })).status).toBe(202);
    const limited = await post({ ...FORM, quantity: '3 MT' });
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBe('3600');
    expect(await limited.json()).toEqual({ status: 'refused', code: 'RATE_LIMITED_IP' });

    await ingress.close();
    await start({ ...ON, CTA_WEB_ENQUIRY_MAX_PER_IP_PER_HOUR: '100', CTA_WEB_ENQUIRY_MAX_PER_EMAIL_PER_DAY: '3' });
    expect(await (await post({ ...FORM, quantity: '4 MT' })).json()).toEqual({ status: 'refused', code: 'RATE_LIMITED_EMAIL' });
    expect((await post({ ...FORM, email: 'other@example.test' })).status).toBe(202);
    expect((await leadEvents(WORKSPACE_A)).filter((event) => event.type === 'crm.lead.captured')).toHaveLength(3);
  });

  it('takes partner posts with the internal token into the caller workspace as source API', async () => {
    await start(ON);
    expect(await (await postApi(FORM, { token: 'w'.repeat(40) })).json()).toMatchObject({ code: 'UNAUTHORIZED' });
    expect(await (await postApi(FORM, { workspace: 'not-a-uuid' })).json()).toMatchObject({ code: 'WORKSPACE_NOT_CONFIGURED' });

    const accepted = await postApi({ ...FORM, external_id: 'AGENT-77' });
    expect(accepted.status).toBe(202);
    expect(await (await postApi({ ...FORM, quantity: '9 MT', external_id: 'AGENT-77' })).json()).toMatchObject({ code: 'DUPLICATE' });

    const events = await leadEvents(WORKSPACE_B);
    expect(events).toHaveLength(1);
    expect(events[0]?.data).toMatchObject({ channel: 'api', externalId: 'AGENT-77' });
    expect(await leadEvents(WORKSPACE_A)).toEqual([]);
  });
});
