import { beforeEach, describe, expect, it } from 'vitest';

import { checkCaseSlas } from '../check-case-slas';
import { openCase } from '../open-case.command';
import { createCaseTransitionPolicy, evaluateSla } from '../service-case-policy';
import { InMemoryCrmGateway } from '../testing/in-memory-crm-gateway';
import { transitionRecord } from '../transition-record.command';

const ist = (local: string) => new Date(`${local}+05:30`);
const policy = createCaseTransitionPolicy();

describe('service cases with SLA', () => {
  let gateway: InMemoryCrmGateway;

  beforeEach(() => {
    gateway = new InMemoryCrmGateway();
    gateway.seed('person', { id: 'person-1', emails: { primaryEmail: 'buyer@example.com' }, companyId: 'company-1' });
  });

  const open = (overrides: Record<string, unknown> = {}, now = ist('2026-12-07T10:00:00')) =>
    openCase(gateway, { caseKey: '<m1@example.com>', subject: 'COA missing for lot 42', customerEmail: 'Buyer@Example.com', category: 'DOCUMENTATION', ...overrides }, { now });

  const move = async (toStage: string, now: Date, extra: Record<string, unknown> = {}) => {
    const record = gateway.all('serviceCase')[0] as Record<string, unknown> & { id: string };
    return transitionRecord(gateway, policy, { recordId: record.id, toStage, expectedVersion: Number(record.stageVersion), actor: 'agent-1', ...extra }, now);
  };

  it('opens one case per message, routes known senders to their queue with SLA dates', async () => {
    const first = await open();
    const again = await open();

    expect(first).toMatchObject({ ok: true, outcome: 'opened', queue: 'SERVICE' });
    expect(again).toMatchObject({ ok: true, outcome: 'already_open' });
    expect(gateway.all('serviceCase')).toHaveLength(1);
    expect(gateway.all('serviceCase')[0]).toMatchObject({
      status: 'NEW', priority: 'NORMAL', personId: 'person-1', companyId: 'company-1', slaBreach: 'NONE',
      firstResponseDueAt: ist('2026-12-08T10:00:00').toISOString(),
      resolutionDueAt: ist('2026-12-12T10:00:00').toISOString(),
    });
  });

  it('puts unknown senders in intake, raises quality complaints to HIGH and escalates the excluded party', async () => {
    expect(await open({ caseKey: 'k2', customerEmail: 'stranger@example.com' })).toMatchObject({ queue: 'INTAKE' });
    await open({ caseKey: 'k3', category: 'QUALITY_COMPLAINT' });
    expect(gateway.all('serviceCase').find((record) => record.caseKey === 'k3')).toMatchObject({ priority: 'HIGH' });
    expect(await open({ caseKey: 'k4', subject: 'Invoice from SA Rawther Spices' })).toMatchObject({ ok: false, code: 'ESCALATION_REQUIRED' });
    expect(gateway.all('serviceCase')).toHaveLength(2);
  });

  it('needs an assignee to open, pauses while waiting on the customer and shifts due dates on resume', async () => {
    await open();
    expect(await move('OPEN', ist('2026-12-07T10:05:00'))).toMatchObject({ ok: false, code: 'MISSING_REQUIRED_FIELDS' });
    expect(await move('OPEN', ist('2026-12-07T10:05:00'), { fields: { assignedTo: 'agent-1' } })).toMatchObject({ ok: true });
    await move('WAITING_ON_CUSTOMER', ist('2026-12-07T11:00:00'));
    expect(gateway.all('serviceCase')[0]).toMatchObject({ firstRespondedAt: ist('2026-12-07T11:00:00').toISOString() });

    await move('OPEN', ist('2026-12-08T11:00:00'));

    expect(gateway.all('serviceCase')[0]).toMatchObject({ slaPausedAt: null, slaPausedMinutes: 540, resolutionDueAt: ist('2026-12-14T10:00:00').toISOString() });
  });

  it('requires a resolution code, closes, and reopens only with a reason', async () => {
    await open();
    expect(await move('RESOLVED', ist('2026-12-07T12:00:00'))).toMatchObject({ ok: false, code: 'MISSING_REQUIRED_FIELDS' });
    await move('RESOLVED', ist('2026-12-07T12:00:00'), { fields: { resolutionCode: 'ANSWERED' } });
    await move('CLOSED', ist('2026-12-07T12:30:00'));
    expect(await move('OPEN', ist('2026-12-08T09:30:00'))).toMatchObject({ ok: false, code: 'MISSING_REQUIRED_FIELDS' });
    expect(await move('OPEN', ist('2026-12-08T09:30:00'), { reason: 'Customer says COA still wrong' })).toMatchObject({ ok: true });
    expect(gateway.all('serviceCase')[0]).toMatchObject({ reopenCount: 1, resolvedAt: null, closedAt: null, resolutionCode: null });
  });

  it('marks breaches once from the sweep and at resolution, and never clears them', async () => {
    await open({ priority: 'URGENT' });
    expect(evaluateSla(gateway.all('serviceCase')[0] as Record<string, unknown>, ist('2026-12-07T10:59:00'))).toBe('NONE');

    const sweep = await checkCaseSlas(gateway, ist('2026-12-07T11:30:00'));
    const repeat = await checkCaseSlas(gateway, ist('2026-12-07T11:45:00'));
    expect(sweep).toMatchObject({ checked: 1, newlyBreached: 1 });
    expect(repeat.newlyBreached).toBe(0);
    expect(gateway.all('serviceCase')[0]).toMatchObject({ slaBreach: 'FIRST_RESPONSE', escalatedAt: ist('2026-12-07T11:30:00').toISOString() });

    await move('RESOLVED', ist('2026-12-08T12:00:00'), { fields: { resolutionCode: 'ANSWERED' } });
    expect(gateway.all('serviceCase')[0]).toMatchObject({ slaBreach: 'BOTH' });
  });

  it('does not count time waiting on the customer toward a breach', async () => {
    await open({ priority: 'URGENT' });
    await move('WAITING_ON_CUSTOMER', ist('2026-12-07T10:30:00'));

    expect(evaluateSla(gateway.all('serviceCase')[0] as Record<string, unknown>, ist('2026-12-09T10:00:00'))).toBe('NONE');
  });
});
