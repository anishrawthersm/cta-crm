import { beforeEach, describe, expect, it } from 'vitest';

import { sequenceSpecHash, validateSequenceSteps, type SequenceStep } from '../sequence-definition';
import { advanceSequences, enrollInSequence, publishSequence, reviseSequence, stopEnrollment, type EmailQueueResult } from '../sequence.commands';
import { InMemoryCrmGateway } from '../testing/in-memory-crm-gateway';

const ist = (local: string) => new Date(`${local}+05:30`);
const STEPS: SequenceStep[] = [
  { id: 'intro', type: 'email', subject: 'Botanical extracts for {{companyName}}', body: 'Dear {{firstName}}, here is our price list.', purpose: 'marketing' },
  { id: 'pause', type: 'wait', businessDays: 3 },
  { id: 'check', type: 'branch', condition: 'has_open_quotation', thenStepId: 'call', elseStepId: 'nudge' },
  { id: 'nudge', type: 'email', subject: 'Following up', body: 'Any requirement this quarter?', purpose: 'marketing' },
  { id: 'call', type: 'task', title: 'Call the buyer' },
];

describe('sequence definitions', () => {
  it('accepts forward-only steps and rejects loops, unknown merge fields and bad waits', () => {
    expect(validateSequenceSteps(STEPS).ok).toBe(true);
    const bad = validateSequenceSteps([
      { id: 'a', type: 'email', subject: 'Hi {{lastName}}', body: 'x', purpose: 'marketing' },
      { id: 'b', type: 'branch', condition: 'replied', thenStepId: 'a', elseStepId: 'zz' },
      { id: 'c', type: 'wait', businessDays: 0 },
    ]);
    expect(bad.ok).toBe(false);
    expect(bad.ok ? [] : bad.errors).toEqual([
      'step 1: unknown merge field {{lastName}}',
      'step 2: branch may only jump forward (no loops)',
      'step 2: branch target zz does not exist',
      'step 3: wait must be 1–60 business days',
    ]);
  });
});

describe('sequence lifecycle', () => {
  let gateway: InMemoryCrmGateway;
  let queued: { logicalSendId: string; to: string; subject: string; text: string }[];
  const queueEmail = async (message: { logicalSendId: string; to: string; subject: string; text: string }): Promise<EmailQueueResult> => {
    queued.push(message);
    return { status: 'queued', operationId: `op-${queued.length}` };
  };
  const advance = (now: Date) => advanceSequences(gateway, { queueEmail }, now);
  const enrollment = () => gateway.all('sequenceEnrollment')[0] as Record<string, unknown>;

  beforeEach(async () => {
    queued = [];
    gateway = new InMemoryCrmGateway();
    gateway.seed('company', { id: 'co-1', name: 'Hamburg Botanicals GmbH' });
    gateway.seed('person', { id: 'p-1', name: { firstName: 'Lena' }, emails: { primaryEmail: 'lena@example.com' }, companyId: 'co-1' });
    gateway.seed('sequence', { id: 'seq-1', name: 'Price list outreach', sequenceKey: 'price-list', version: 1, versionKey: 'price-list@1', status: 'DRAFT', steps: STEPS });
    await publishSequence(gateway, { sequenceId: 'seq-1', actor: 'anish' }, ist('2026-12-07T09:00:00'));
  });

  it('publishes once, enrolls once and refuses drafts', async () => {
    expect(gateway.all('sequence')[0]).toMatchObject({ status: 'PUBLISHED', specHash: sequenceSpecHash(STEPS) });
    expect(await publishSequence(gateway, { sequenceId: 'seq-1', actor: 'anish' })).toMatchObject({ ok: false, code: 'TRANSITION_NOT_ALLOWED' });

    const first = await enrollInSequence(gateway, { versionKey: 'price-list@1', personId: 'p-1', actor: 'anish' }, ist('2026-12-07T10:00:00'));
    const again = await enrollInSequence(gateway, { versionKey: 'price-list@1', personId: 'p-1', actor: 'anish' });
    expect(first).toMatchObject({ ok: true, outcome: 'enrolled' });
    expect(again).toMatchObject({ ok: true, outcome: 'already_enrolled' });
    expect(await enrollInSequence(gateway, { versionKey: 'price-list@9', personId: 'p-1', actor: 'anish' })).toMatchObject({ ok: false });
  });

  it('runs email, wait and branch steps with merge fields, then completes', async () => {
    await enrollInSequence(gateway, { versionKey: 'price-list@1', personId: 'p-1', actor: 'anish' }, ist('2026-12-07T10:00:00'));

    await advance(ist('2026-12-07T10:05:00'));
    expect(queued[0]).toMatchObject({ to: 'lena@example.com', subject: 'Botanical extracts for Hamburg Botanicals GmbH', text: 'Dear Lena, here is our price list.', recipientVerification: { status: 'unverified', guessed: false } });
    expect(queued[0]?.logicalSendId).toMatch(/^seq:.+:intro$/);

    await advance(ist('2026-12-07T11:00:00'));
    expect(enrollment()).toMatchObject({ currentStepId: 'check', nextStepAt: ist('2026-12-10T11:00:00').toISOString() });
    expect((await advance(ist('2026-12-08T11:00:00'))).advanced).toBe(0);

    await advance(ist('2026-12-10T11:00:00'));
    expect(enrollment()).toMatchObject({ currentStepId: 'nudge' });
    await advance(ist('2026-12-10T11:01:00'));
    await advance(ist('2026-12-10T11:02:00'));

    expect(queued.map((message) => message.subject)).toEqual(['Botanical extracts for Hamburg Botanicals GmbH', 'Following up']);
    expect(gateway.all('task')).toHaveLength(1);
    expect(enrollment()).toMatchObject({ status: 'COMPLETED' });
    expect((enrollment().history as { event: string; passed?: boolean }[]).find((entry) => entry.event === 'branch')).toMatchObject({ passed: false });
  });

  it('advances a contact who has no company without looking up opportunities', async () => {
    await enrollInSequence(gateway, { versionKey: 'price-list@1', personId: 'p-1', actor: 'anish' }, ist('2026-12-07T10:00:00'));
    await gateway.updateRecord('sequenceEnrollment', String(enrollment().id), { companyId: '' });
    const lookups: unknown[] = [];
    const listRecordsWhere = gateway.listRecordsWhere.bind(gateway);
    gateway.listRecordsWhere = async (table, where, limit) => {
      if (table === 'opportunity') lookups.push(where);
      return listRecordsWhere(table, where, limit);
    };
    await advance(ist('2026-12-07T13:00:00'));
    expect(lookups).toEqual([]);
    expect(enrollment().status).not.toBe('STOPPED');
  });

  it('stops on reply, on conversion, on a changed definition and on a manual stop', async () => {
    await enrollInSequence(gateway, { versionKey: 'price-list@1', personId: 'p-1', actor: 'anish' }, ist('2026-12-07T10:00:00'));
    gateway.seed('enquiry', { id: 'e-1', contactId: 'p-1', createdAt: ist('2026-12-07T12:00:00').toISOString() });
    await advance(ist('2026-12-07T13:00:00'));
    expect(enrollment()).toMatchObject({ status: 'STOPPED', stopReason: 'replied' });
    expect(queued).toHaveLength(0);

    gateway.table('enquiry').clear();
    gateway.table('sequenceEnrollment').clear();
    await enrollInSequence(gateway, { versionKey: 'price-list@1', personId: 'p-1', actor: 'anish' }, ist('2026-12-07T14:00:00'));
    gateway.seed('opportunity', { id: 'o-1', companyId: 'co-1', stage: 'CUSTOMER' });
    await advance(ist('2026-12-07T15:00:00'));
    expect(enrollment()).toMatchObject({ status: 'STOPPED', stopReason: 'converted' });

    gateway.table('opportunity').clear();
    gateway.table('sequenceEnrollment').clear();
    await enrollInSequence(gateway, { versionKey: 'price-list@1', personId: 'p-1', actor: 'anish' }, ist('2026-12-07T14:00:00'));
    await gateway.updateRecord('sequence', 'seq-1', { steps: [...STEPS, { id: 'extra', type: 'task', title: 'Sneaked in' }] });
    await advance(ist('2026-12-07T15:00:00'));
    expect(enrollment()).toMatchObject({ status: 'STOPPED', stopReason: 'definition_changed' });

    await gateway.updateRecord('sequence', 'seq-1', { steps: STEPS });
    gateway.table('sequenceEnrollment').clear();
    const enrolled = await enrollInSequence(gateway, { versionKey: 'price-list@1', personId: 'p-1', actor: 'anish' });
    expect(await stopEnrollment(gateway, { enrollmentId: enrolled.ok ? enrolled.enrollmentId : '', reason: '', actor: 'anish' })).toMatchObject({ ok: false });
    expect(await stopEnrollment(gateway, { enrollmentId: enrolled.ok ? enrolled.enrollmentId : '', reason: 'Buyer asked to pause', actor: 'anish' })).toMatchObject({ ok: true });
  });

  it('turns an email step into a manual task when the send gateway is not configured', async () => {
    await enrollInSequence(gateway, { versionKey: 'price-list@1', personId: 'p-1', actor: 'anish' }, ist('2026-12-07T10:00:00'));
    await advanceSequences(gateway, { queueEmail: async () => ({ status: 'unavailable', reason: 'send_gateway_not_configured' }) }, ist('2026-12-07T10:05:00'));

    expect(gateway.all('task')[0]).toMatchObject({ title: 'Send by hand: Botanical extracts for {{companyName}} (Lena)' });
    expect(enrollment()).toMatchObject({ currentStepId: 'pause' });
  });

  it('revises a published version into a new draft and keeps enrollments pinned', async () => {
    await enrollInSequence(gateway, { versionKey: 'price-list@1', personId: 'p-1', actor: 'anish' });
    const revised = await reviseSequence(gateway, { sequenceId: 'seq-1' });

    expect(revised).toMatchObject({ ok: true, versionKey: 'price-list@2' });
    expect(gateway.all('sequence').map((sequence) => [sequence.versionKey, sequence.status])).toEqual([['price-list@1', 'PUBLISHED'], ['price-list@2', 'DRAFT']]);
    expect(enrollment()).toMatchObject({ sequenceVersionKey: 'price-list@1' });
  });
});
