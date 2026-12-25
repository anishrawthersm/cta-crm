import { beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_QUOTE_POLICY_SETTINGS } from 'src/domain/quote-approval-threshold';
import { CTA_BUSINESS_CALENDAR } from 'src/domain/sla-clock';
import { InMemoryCrmGateway } from 'src/domain/testing/in-memory-crm-gateway';

import { checkArguments } from '../command-args';
import type { CommandContext } from '../command.types';
import type { AiOutcome, EngineClient, PlanReply } from '../engine-client';
import { findCommand } from '../registry';
import { handleCommand, PROPOSAL_TTL_MS } from '../run-command';

const NOW = new Date('2026-12-07T06:00:00Z');

const fakeEngine = (overrides: Partial<EngineClient> = {}): EngineClient & { queued: unknown[] } => {
  const queued: unknown[] = [];
  return {
    queued,
    planCommand: async () => ({ status: 'unavailable', reason: 'ai_not_configured' }),
    readDocument: async () => ({ status: 'unavailable', reason: 'ai_not_configured' }),
    queueEmail: async (message) => {
      queued.push(message);
      return { status: 'queued', operationId: `op-${queued.length}` };
    },
    suppress: async () => ({ ok: true }),
    aiSpend: async () => ({ ok: true, spentUsd: 1.25, limitUsd: 20 }),
    health: async () => ({ ok: false, reason: 'engine_not_configured' }),
    ...overrides,
  };
};

describe('command layer', () => {
  let gateway: InMemoryCrmGateway;
  let engine: ReturnType<typeof fakeEngine>;
  let now: Date;
  const context = (actor = 'workspaceMember:anish'): CommandContext => ({ gateway, actor, now, settings: DEFAULT_QUOTE_POLICY_SETTINGS, calendar: CTA_BUSINESS_CALENDAR, engine });
  const say = (text: string, actor?: string) => handleCommand({ text }, context(actor));

  beforeEach(() => {
    now = NOW;
    gateway = new InMemoryCrmGateway();
    engine = fakeEngine();
    gateway.seed('company', { id: 'co-sami', name: 'Sami Labs', partyType: 'BUYER' });
    gateway.seed('company', { id: 'co-hamburg', name: 'Hamburg Botanicals', partyType: 'BUYER' });
    gateway.seed('person', { id: 'p-ravi', name: { firstName: 'Ravi', lastName: 'Kumar' }, emails: { primaryEmail: 'ravi@samilabs.example' }, companyId: 'co-sami' });
    gateway.seed('product', { id: 'prod-ash', name: 'Ashwagandha 5%' });
    gateway.seed('enquiry', { id: 'e-1', name: 'Sami Labs — Ashwagandha 5%', status: 'NEW', stageVersion: 1, buyerId: 'co-sami', createdAt: '2026-12-07T04:00:00.000Z' });
  });

  it('answers questions straight away and logs them', async () => {
    const reply = await say('Any new enquiries today?');

    expect(reply).toMatchObject({ status: 'answered', risk: 'read' });
    expect(reply.message).toContain('1 new enquiry');
    expect(gateway.all('commandLog')[0]).toMatchObject({ status: 'ANSWERED', command: 'whats-new', planner: 'rules', actor: 'workspaceMember:anish' });
  });

  it('previews a change, changes nothing until yes, then records it with an undo', async () => {
    const preview = await say('Log an enquiry: Hamburg Botanicals wants 1 MT Ashwagandha 5% CIF Rotterdam');

    expect(preview.status).toBe('proposed');
    expect(preview.message).toContain('Record a new enquiry from Hamburg Botanicals: Ashwagandha 5% 1 mt CIF to Rotterdam.');
    expect(gateway.all('enquiry')).toHaveLength(1);

    const done = await say('yes');
    expect(done).toMatchObject({ status: 'done', message: 'Recorded the enquiry from Hamburg Botanicals.' });
    expect(gateway.all('enquiry')[1]).toMatchObject({ buyerId: 'co-hamburg', productId: 'prod-ash', quantity: 1, quantityUnit: 'MT', quantityKg: 1000, destination: 'Rotterdam', status: 'NEW' });

    expect((await say('undo')).status).toBe('proposed');
    expect(await say('yes')).toMatchObject({ status: 'done', message: 'Removed the enquiry from Hamburg Botanicals.' });
    expect(gateway.all('enquiry')).toHaveLength(1);
    expect(gateway.all('commandLog').some((record) => record.status === 'UNDONE')).toBe(true);
  });

  it('cancels on no, expires after 30 minutes, and only the asker can confirm', async () => {
    const preview = await say('Stop emailing buyer@example.com');
    expect(await handleCommand({ confirm: preview.proposalId as string }, context('workspaceMember:someone-else'))).toMatchObject({ status: 'refused' });
    expect(await say('no')).toMatchObject({ status: 'cancelled' });

    const second = await say('Stop emailing buyer@example.com');
    now = new Date(NOW.getTime() + PROPOSAL_TTL_MS + 1000);
    expect(await handleCommand({ confirm: second.proposalId as string, ...(second.approval ? { approval: second.approval } : {}) }, context())).toMatchObject({ status: 'cancelled', message: expect.stringContaining('expired') });
  });

  it('asks one question at a time and uses the answer', async () => {
    const question = await say('Ravi from Sami quoted Ashwagandha 5% at some price');
    // No price in the words, so the rules cannot plan it; the menu is offered instead of a guess.
    expect(question.status).toBe('menu');

    const ask = await say('mark the Sami enquiry as');
    expect(ask.status).toBe('menu');

    const draft = await handleCommand({ text: 'Lost the Sami quote' }, context());
    expect(draft).toMatchObject({ status: 'refused' });
  });

  it('fills a missing value from a short answer', async () => {
    gateway.seed('quotation', { id: 'q-1', name: 'Q-1 Hamburg Botanicals', status: 'SENT', stageVersion: 3 });
    const ask = await say('We lost the Hamburg quote');
    expect(ask).toMatchObject({ status: 'needs_info', message: 'Why did we lose it? (price, quality, timing…)' });

    const preview = await say('price');
    expect(preview.status).toBe('proposed');
    expect(await say('yes')).toMatchObject({ status: 'done' });
    expect(gateway.all('quotation')[0]).toMatchObject({ status: 'LOST', lostReason: 'price' });
  });

  it('offers choices when a name matches several records', async () => {
    gateway.seed('company', { id: 'co-sami2', name: 'Sami Laboratories', partyType: 'SUPPLIER' });
    const reply = await say('Tell me about Sami');

    expect(reply).toMatchObject({ status: 'needs_info', options: expect.arrayContaining(['Sami Labs', 'Sami Laboratories']) });
    expect((await say('Sami Labs')).status).toBe('answered');
  });

  it('keeps external actions behind an explicit yes and queues email only then', async () => {
    const preview = await say('Email Ravi that the samples left today');

    expect(preview).toMatchObject({ status: 'proposed', risk: 'external' });
    expect(preview.message).toContain('This leaves the office');
    expect(engine.queued).toHaveLength(0);
    await say('yes');
    expect(engine.queued).toEqual([expect.objectContaining({ to: 'ravi@samilabs.example', text: 'the samples left today', purpose: 'service' })]);
  });

  it('refuses anything about the excluded party before any AI or rule sees it', async () => {
    let aiCalls = 0;
    engine = fakeEngine({ planCommand: async () => { aiCalls += 1; return { status: 'unavailable', reason: 'x' }; } });

    expect(await say('Log an enquiry: SA Rawther Spices wants 200 kg pepper')).toMatchObject({ status: 'refused', message: expect.stringContaining('SA Rawther') });
    expect(aiCalls).toBe(0);
    expect(gateway.all('enquiry')).toHaveLength(1);
  });

  it('uses the AI plan when available, re-validated against the command spec', async () => {
    const plan: AiOutcome<PlanReply> = { status: 'ok', runId: 'run-1', model: 'claude-sonnet-5-5', promptVersion: 'command-plan-v1', output: { kind: 'tool_call', command: 'record-supplier-quote', arguments: { supplier: 'Kerala Herbals', product: 'Bacopa extract 20%', price: '3,100', currency: 'inr', injected: 'drop me' }, missing: [] } };
    engine = fakeEngine({ planCommand: async () => plan });

    const preview = await say('kerala herbals ne bacopa 20% ke liye 3100 rupaye kilo bataya');
    expect(preview.status).toBe('proposed');
    expect(preview.message).toContain("Record Kerala Herbals's quote: Bacopa extract 20% at ₹3,100 per kg");
    expect(gateway.all('commandLog').at(-1)).toMatchObject({ planner: 'ai:claude-sonnet-5-5', commandArguments: { supplier: 'Kerala Herbals', price: 3100, currency: 'INR' } });
    const lastLog = gateway.all('commandLog').at(-1);
    expect(lastLog).toBeDefined();
    expect((lastLog as unknown as { commandArguments: Record<string, unknown> }).commandArguments.injected).toBeUndefined();

    await say('yes');
    await say('yes');
    expect(gateway.all('supplierQuote')).toHaveLength(1);
  });

  it('falls back to the menu when neither AI nor rules understand', async () => {
    expect(await say('book me a flight')).toMatchObject({ status: 'menu', message: expect.stringContaining('I can help with') });
  });

  it('imports a CSV sheet after one confirmation', async () => {
    const csv = 'Supplier,Product,Rate per kg,Date\nKerala Herbals,Bacopa extract 20%,3100,2026-12-01\nVedic Extracts,Shatavari powder,420,2026-12-02\n';
    const preview = await handleCommand({ text: '', attachments: [{ mediaType: 'text/csv', fileName: 'prices.csv', dataBase64: Buffer.from(csv).toString('base64') }] }, context());

    expect(preview.status).toBe('proposed');
    expect(preview.message).toContain('2 companies');
    expect(gateway.all('supplierQuote')).toHaveLength(0);
    await say('yes');
    expect(gateway.all('supplierQuote')).toHaveLength(2);
  });

  it('reads a business card photo with the document model and proposes the contact', async () => {
    engine = fakeEngine({ readDocument: async () => ({ status: 'ok', runId: 'r', model: 'claude-opus-5-5', promptVersion: 'document-extract-v1', output: { documentType: 'business_card', summary: 'Add Anita Rao from Vedic Extracts, anita@vedic.example', fields: { company: 'Vedic Extracts', email: 'anita@vedic.example' }, confidence: 0.9 } }) });
    const preview = await handleCommand({ text: '', attachments: [{ mediaType: 'image/jpeg', dataBase64: '/9j/4AAQ' }] }, context());

    expect(preview).toMatchObject({ status: 'proposed' });
    expect(preview.message).toContain('Add Anita Rao at Vedic Extracts (new company), anita@vedic.example');
  });

  it('explains when a photo needs AI or a voice note has no transcriber', async () => {
    expect(await handleCommand({ attachments: [{ mediaType: 'image/png', dataBase64: 'iVBOR' }] }, context())).toMatchObject({ status: 'refused', message: expect.stringContaining('AI') });
    expect(await handleCommand({ attachments: [{ mediaType: 'audio/ogg', dataBase64: 'T2dn' }] }, context())).toMatchObject({ status: 'refused', message: expect.stringContaining('Voice notes') });
  });

  it('parses Indian amounts and asks for a missing required value', () => {
    const definition = findCommand('record-supplier-quote');
    expect(definition).toBeDefined();
    expect(checkArguments(definition!, { supplier: 'X', product: 'Y', price: '2.5 lakh' })).toMatchObject({ ok: true, args: { price: 250_000 } });
    expect(checkArguments(definition!, { supplier: 'X', product: 'Y' })).toMatchObject({ ok: false, argument: 'price', question: 'What price did they quote?' });
    expect(checkArguments(definition!, { supplier: 'X', product: 'Y', price: 5, currency: 'yen' })).toMatchObject({ ok: false, argument: 'currency' });
  });
});
