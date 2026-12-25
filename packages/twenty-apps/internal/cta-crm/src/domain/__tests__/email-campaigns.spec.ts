import { beforeEach, describe, expect, it } from 'vitest';

import { matchesSegment, parseSegmentRule, recipientVerificationOf } from '../campaign-audience';
import {
  approveCampaign,
  cancelCampaign,
  checkCampaign,
  isTemplateIntact,
  previewTemplate,
  publishTemplate,
  readCampaignSettings,
  reviseTemplate,
  runDueCampaigns,
  testSendTemplate,
  updateListMembers,
  validateTemplateContent,
  type CampaignEmail,
  type CampaignSettings,
} from '../email-campaigns';
import type { EmailQueueResult } from '../sequence.commands';
import { InMemoryCrmGateway } from '../testing/in-memory-crm-gateway';

const SETTINGS: CampaignSettings = { senderConnectionId: 'esp-1', testRecipients: ['marketing@centraltradeagency.co.in'], internalDomains: ['centraltradeagency.co.in', 'centraltradeagency.com'], maxAudience: 50 };
const NOW = new Date('2026-12-17T06:00:00Z');

describe('segment rules', () => {
  it('accepts known conditions and reports every mistake', () => {
    expect(parseSegmentRule({ countries: ['Germany'], tiers: ['A'], tagsAny: ['NUTRACEUTICAL'] })).toEqual({ ok: true, rule: { countries: ['Germany'], tiers: ['A'], tagsAny: ['NUTRACEUTICAL'] } });
    expect(parseSegmentRule({ tiers: ['Z'], colour: ['red'], partyTypes: [] })).toEqual({
      ok: false,
      errors: ['tiers: unknown Z', 'unknown condition colour; use countries, tiers, partyTypes, tagsAny, productIds', 'partyTypes must be a non-empty list of values'],
    });
    expect(parseSegmentRule({})).toEqual({ ok: false, errors: ['a segment needs at least one condition'] });
  });

  it('needs every condition, any value within one', () => {
    const rule = { countries: ['germany', 'France'], tagsAny: ['PHARMA', 'NUTRACEUTICAL'], productIds: ['bacopa'] };
    const member = { person: { id: 'p' }, company: { id: 'c', address: { addressCountry: 'Germany' }, tags: ['NUTRACEUTICAL'] }, productIds: ['bacopa'] };
    expect(matchesSegment(rule, member)).toBe(true);
    expect(matchesSegment(rule, { ...member, productIds: ['ashwagandha'] })).toBe(false);
    expect(matchesSegment(rule, { ...member, company: { ...member.company, address: { addressCountry: 'Spain' } } })).toBe(false);
  });

  it('turns the CRM ListClean field into send evidence, and a guessed address stays guessed', () => {
    expect(recipientVerificationOf({ id: 'p', emailVerification: 'VALID', emailVerifiedAt: '2026-12-01T00:00:00Z' })).toEqual({ status: 'valid', guessed: false, verifiedAt: '2026-12-01T00:00:00Z' });
    expect(recipientVerificationOf({ id: 'p', emailVerification: 'VALID', emailOrigin: 'GUESSED' })).toEqual({ status: 'valid', guessed: true });
    expect(recipientVerificationOf({ id: 'p' })).toEqual({ status: 'unverified', guessed: false });
  });
});

describe('email templates', () => {
  let gateway: InMemoryCrmGateway;
  beforeEach(() => {
    gateway = new InMemoryCrmGateway();
  });

  it('accepts plain text with known merge fields only', () => {
    expect(validateTemplateContent('Prices for {{companyName}}', 'Dear {{firstName}},\nPlease find our list.')).toEqual([]);
    expect(validateTemplateContent('Two\nlines', '<p>Hi</p><img src="https://track.example/p.gif"> {{discount}}')).toEqual([
      'subject must be one line of at most 200 characters',
      'write plain text: HTML tags and images are not allowed',
      'unknown merge field {{discount}}; use {{firstName}}, {{lastName}}, {{companyName}}, {{country}}',
    ]);
  });

  it('freezes a published version: a later edit shows, and a revision is a new draft', async () => {
    const draft = gateway.seed('emailTemplate', { name: 'Price list', templateKey: 'price-list', version: 1, versionKey: 'price-list@1', status: 'DRAFT', subject: 'December prices', body: 'Dear {{firstName}}, our prices.' });

    expect(await publishTemplate(gateway, { templateId: draft.id, actor: 'anish' }, NOW)).toMatchObject({ ok: true, versionKey: 'price-list@1' });
    const published = (await gateway.findRecord('emailTemplate', draft.id)) as Record<string, unknown> & { id: string };
    expect(isTemplateIntact(published)).toBe(true);
    expect(isTemplateIntact({ ...published, body: 'Dear {{firstName}}, new prices.' })).toBe(false);
    expect(await publishTemplate(gateway, { templateId: draft.id, actor: 'anish' })).toMatchObject({ ok: false, code: 'TRANSITION_NOT_ALLOWED' });

    const revised = await reviseTemplate(gateway, { templateId: draft.id });
    expect(revised).toMatchObject({ ok: true, versionKey: 'price-list@2' });
    expect(gateway.all('emailTemplate').map((template) => [template.versionKey, template.status])).toEqual([['price-list@1', 'PUBLISHED'], ['price-list@2', 'DRAFT']]);
  });

  it('previews with a real contact and flags merge fields that would be empty', async () => {
    const template = gateway.seed('emailTemplate', { versionKey: 'note@1', status: 'DRAFT', subject: 'Bacopa note for {{companyName}}', body: 'Dear {{firstName}} {{lastName}}, from {{country}}' });
    const company = gateway.seed('company', { name: 'Hamburg Botanicals GmbH', address: { addressCountry: 'Germany' } });
    const person = gateway.seed('person', { name: { firstName: 'Lena', lastName: '' }, emails: { primaryEmail: 'lena@example.com' }, companyId: company.id });

    expect(await previewTemplate(gateway, { templateId: template.id, personId: person.id })).toEqual({
      ok: true, to: 'lena@example.com', subject: 'Bacopa note for Hamburg Botanicals GmbH', body: 'Dear Lena , from Germany', emptyMergeFields: ['lastName'], problems: [],
    });
  });

  it('sends a test only to the internal test addresses', async () => {
    const template = gateway.seed('emailTemplate', { versionKey: 'note@1', status: 'DRAFT', subject: 'Note', body: 'Dear {{firstName}}' });
    const queued: CampaignEmail[] = [];
    const ports = { queueEmail: async (message: CampaignEmail): Promise<EmailQueueResult> => (queued.push(message), { status: 'queued', operationId: 'op' }) };

    expect(await testSendTemplate(gateway, ports, { templateId: template.id, to: 'buyer@example.com' }, SETTINGS, NOW)).toMatchObject({ ok: false, code: 'VALIDATION_FAILED' });
    expect(await testSendTemplate(gateway, ports, { templateId: template.id, to: 'marketing@centraltradeagency.co.in' }, { ...SETTINGS, testRecipients: [] })).toMatchObject({ ok: false });
    // An outside address on the allowlist by mistake is still refused.
    expect(await testSendTemplate(gateway, ports, { templateId: template.id, to: 'me@example.com' }, { ...SETTINGS, testRecipients: ['me@example.com'] })).toMatchObject({ ok: false });
    expect(await testSendTemplate(gateway, ports, { templateId: template.id, to: 'Marketing@CentralTradeAgency.co.in' }, SETTINGS, NOW)).toMatchObject({ ok: true, queued: true });
    expect(queued).toEqual([{ logicalSendId: 'template-test:note@1:marketing@centraltradeagency.co.in:2026-12-17T06:00', to: 'marketing@centraltradeagency.co.in', subject: '[Test] Note', text: 'Dear Test', purpose: 'marketing', connectionId: 'esp-1', listId: 'test-sends' }]);
  });
});

describe('campaigns', () => {
  let gateway: InMemoryCrmGateway;
  let queued: CampaignEmail[];
  const ports = { queueEmail: async (message: CampaignEmail): Promise<EmailQueueResult> => (queued.push(message), { status: 'queued', operationId: `op-${queued.length}` }) };
  const run = (now = NOW) => runDueCampaigns(gateway, ports, SETTINGS, now);
  const campaign = () => gateway.all('emailCampaign')[0] as Record<string, unknown> & { id: string };
  const person = (firstName: string, email: string | undefined, companyId: string, extra: Record<string, unknown> = {}) =>
    gateway.seed('person', { name: { firstName, lastName: 'Buyer' }, emails: { primaryEmail: email }, companyId, emailVerification: 'VALID', ...extra });

  beforeEach(async () => {
    gateway = new InMemoryCrmGateway();
    queued = [];
    const de = gateway.seed('company', { name: 'Hamburg Botanicals GmbH', tier: 'A', tags: ['NUTRACEUTICAL'], address: { addressCountry: 'Germany' } });
    const fr = gateway.seed('company', { name: 'Lyon Naturals', tier: 'B', tags: ['COSMETICS'], address: { addressCountry: 'France' } });
    person('Lena', 'lena@example.com', de.id);
    person('Jonas', 'jonas@example.com', de.id, { emailVerification: 'UNVERIFIED' });
    person('Guess', 'info@example.com', de.id, { emailOrigin: 'GUESSED' });
    person('', 'noname@example.com', de.id);
    person('Nomail', undefined, de.id);
    person('Claire', 'claire@example.com', fr.id);
    gateway.seed('contactList', { name: 'German nutraceutical buyers', listKey: 'de-nutra', kind: 'SEGMENT', segmentRule: { countries: ['Germany'], tagsAny: ['NUTRACEUTICAL'] } });
    const template = gateway.seed('emailTemplate', { versionKey: 'price-list@1', status: 'DRAFT', subject: 'December prices for {{companyName}}', body: 'Dear {{firstName}}, our prices.' });
    await publishTemplate(gateway, { templateId: template.id, actor: 'anish' }, NOW);
    gateway.seed('emailCampaign', { name: 'December price list', status: 'DRAFT', templateVersionKey: 'price-list@1', listKey: 'de-nutra' });
  });

  it('checks the audience before approval: who can be emailed and why the others cannot', async () => {
    expect(await checkCampaign(gateway, { campaignId: campaign().id }, SETTINGS)).toMatchObject({
      ok: true, audienceSize: 5, sendable: 1, problems: [],
      skipped: { not_verified_unverified: 1, guessed_address: 1, empty_merge_field: 1, no_email_address: 1 },
      sample: { to: 'lena@example.com', subject: 'December prices for Hamburg Botanicals GmbH', body: 'Dear Lena, our prices.' },
    });
    expect((await checkCampaign(gateway, { campaignId: campaign().id }, SETTINGS)) as { flaggedEmptyMergeFields: unknown[] }).toMatchObject({ flaggedEmptyMergeFields: [{ emptyMergeFields: ['firstName'] }] });
  });

  it('queues nothing before approval, then queues each sendable contact once with its evidence', async () => {
    expect(await run()).toMatchObject({ queuedCampaigns: 0 });
    expect(await approveCampaign(gateway, { campaignId: campaign().id, actor: 'anish' }, SETTINGS, NOW)).toMatchObject({ ok: true, sendable: 1 });
    expect(campaign()).toMatchObject({ status: 'APPROVED', approvedBy: 'anish' });

    expect(await run()).toMatchObject({ queuedCampaigns: 1, emailsQueued: 1 });
    expect(queued).toEqual([{
      logicalSendId: expect.stringMatching(/^campaign:.+:.+$/), to: 'lena@example.com', subject: 'December prices for Hamburg Botanicals GmbH', text: 'Dear Lena, our prices.',
      purpose: 'marketing', connectionId: 'esp-1', listId: 'de-nutra', campaignId: campaign().id, recipientVerification: { status: 'valid', guessed: false },
    }]);
    expect(campaign()).toMatchObject({ status: 'QUEUED', sendSummary: { queued: 1, skipped: { guessed_address: 1 } } });

    await run();
    expect(queued).toHaveLength(1);
  });

  it('evaluates a segment when it sends, so a contact who matches later is included', async () => {
    await approveCampaign(gateway, { campaignId: campaign().id, actor: 'anish' }, SETTINGS, NOW);
    const lyon = gateway.all('company').find((company) => company.name === 'Lyon Naturals') as { id: string };
    gateway.table('company').set(lyon.id, { ...(gateway.table('company').get(lyon.id) as Record<string, unknown> & { id: string }), tags: ['NUTRACEUTICAL'], address: { addressCountry: 'Germany' } });

    await run();
    expect(queued.map((message) => message.to)).toEqual(['lena@example.com', 'claire@example.com']);
  });

  it('withdraws the approval when the template or the audience rule changes afterwards', async () => {
    await approveCampaign(gateway, { campaignId: campaign().id, actor: 'anish' }, SETTINGS, NOW);
    const template = gateway.all('emailTemplate')[0] as Record<string, unknown> & { id: string };
    gateway.table('emailTemplate').set(template.id, { ...template, body: 'Dear {{firstName}}, prices went up.' });

    expect(await run()).toMatchObject({ approvalsWithdrawn: 1, emailsQueued: 0 });
    expect(campaign()).toMatchObject({ status: 'DRAFT', approvalHash: null, statusNote: expect.stringContaining('Approval withdrawn') });
    expect(await approveCampaign(gateway, { campaignId: campaign().id, actor: 'anish' }, SETTINGS)).toMatchObject({ ok: false, code: 'VALIDATION_FAILED' });

    gateway.table('emailTemplate').set(template.id, { ...template });
    await approveCampaign(gateway, { campaignId: campaign().id, actor: 'anish' }, SETTINGS, NOW);
    const list = gateway.all('contactList')[0] as Record<string, unknown> & { id: string };
    gateway.table('contactList').set(list.id, { ...list, segmentRule: { countries: ['Germany'] } });
    expect(await run()).toMatchObject({ approvalsWithdrawn: 1, emailsQueued: 0 });
    expect(queued).toEqual([]);
  });

  it('waits for the scheduled time and binds the schedule to the approval', async () => {
    gateway.table('emailCampaign').set(campaign().id, { ...campaign(), scheduledAt: '2026-12-18T04:30:00Z' });
    await approveCampaign(gateway, { campaignId: campaign().id, actor: 'anish' }, SETTINGS, NOW);

    expect(await run()).toMatchObject({ notYetDue: 1, emailsQueued: 0 });
    gateway.table('emailCampaign').set(campaign().id, { ...campaign(), scheduledAt: '2026-12-17T04:30:00Z' });
    expect(await run()).toMatchObject({ approvalsWithdrawn: 1 });
  });

  it('keeps a fixed list to its members, refuses oversized audiences and can be cancelled', async () => {
    const list = gateway.seed('contactList', { name: 'Trade fair', listKey: 'fair-2026', kind: 'STATIC', memberPersonIds: [] });
    expect(await updateListMembers(gateway, { listId: list.id, add: ['lena@example.com', 'claire@example.com', 'ghost@example.com'] })).toMatchObject({ ok: true, members: 2, notFound: ['ghost@example.com'] });
    gateway.table('emailCampaign').set(campaign().id, { ...campaign(), listKey: 'fair-2026' });

    expect(await checkCampaign(gateway, { campaignId: campaign().id }, { ...SETTINGS, maxAudience: 1 })).toMatchObject({ ok: false });
    expect(await approveCampaign(gateway, { campaignId: campaign().id, actor: 'anish' }, SETTINGS, NOW)).toMatchObject({ ok: true, audienceSize: 2, sendable: 2 });
    expect(await cancelCampaign(gateway, { campaignId: campaign().id, actor: 'anish', reason: 'Prices not final' })).toMatchObject({ ok: true });
    expect(await run()).toMatchObject({ emailsQueued: 0 });
    expect(campaign()).toMatchObject({ status: 'CANCELLED' });
  });

  it('needs a sender and keeps approved campaigns for retry when the gateway is down', async () => {
    expect(await approveCampaign(gateway, { campaignId: campaign().id, actor: 'anish' }, { ...SETTINGS, senderConnectionId: undefined })).toMatchObject({ ok: false, details: { problems: [expect.stringContaining('set a sender')] } });
    await approveCampaign(gateway, { campaignId: campaign().id, actor: 'anish' }, SETTINGS, NOW);

    const down = { queueEmail: async (): Promise<EmailQueueResult> => ({ status: 'unavailable', reason: 'gateway_unreachable' }) };
    expect(await runDueCampaigns(gateway, down, SETTINGS, NOW)).toMatchObject({ retryLater: 1 });
    expect(campaign()).toMatchObject({ status: 'APPROVED', sendSummary: { notQueued: { gateway_unreachable: 1 } } });
  });

  it('reads its settings with safe defaults', () => {
    expect(readCampaignSettings({})).toEqual({ senderConnectionId: undefined, testRecipients: [], internalDomains: ['centraltradeagency.com', 'centraltradeagency.co.in'], maxAudience: 200 });
    expect(readCampaignSettings({ CTA_CAMPAIGN_TEST_RECIPIENTS: 'A@centraltradeagency.co.in, ', CTA_CAMPAIGN_MAX_AUDIENCE: 'many' })).toMatchObject({ testRecipients: ['a@centraltradeagency.co.in'], maxAudience: 200 });
  });
});
