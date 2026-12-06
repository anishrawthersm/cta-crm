import { randomUUID } from 'node:crypto';

import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { createEventEnvelope, type EventEnvelope } from '../../../contracts/event-envelope.js';
import { createSilentLogger } from '../../../testing/silent-logger.js';
import { createTestPool, resetTestDatabase, WORKSPACE_A, WORKSPACE_B } from '../../../testing/test-database.js';
import { checkContactEligibility, CONSENT_POLICY_VERSION, recordConsentEvent } from '../consent-ledger.js';
import { createConsentRecordingPublisher } from '../consent-recording.publisher.js';

const pool = createTestPool();
const PHONE = '+919800000000';

const consentEvent = (status: 'opted_in' | 'opted_out', purpose: string, time: string, overrides: Partial<EventEnvelope> = {}) =>
  createEventEnvelope({
    id: randomUUID(),
    source: '/cta/connectors/exotel-sms/x',
    type: 'comm.consent.changed',
    time,
    tenantid: WORKSPACE_A,
    correlationid: 'c',
    data: { channel: 'sms', contactPoint: { channel: 'sms', phone: '09800000000' }, status, purpose, evidence: { keyword: 'STOP' } },
    ...overrides,
  });

const eligibility = (purpose: 'marketing' | 'transactional' | 'service', workspaceId = WORKSPACE_A) =>
  checkContactEligibility(pool, workspaceId, { contactPoint: { channel: 'sms', phone: PHONE }, purpose, now: new Date('2026-12-06T12:00:00Z') });

describe('consent ledger and eligibility', () => {
  beforeEach(() => resetTestDatabase(pool));
  afterAll(() => pool.end());

  it('records an event once even when redelivered, and ignores events without a contact point', async () => {
    const event = consentEvent('opted_out', 'all', '2026-12-06T10:00:00Z');

    expect(await recordConsentEvent(pool, event)).toBe('recorded');
    expect(await recordConsentEvent(pool, event)).toBe('duplicate');
    expect(await recordConsentEvent(pool, { ...event, id: randomUUID(), data: { status: 'opted_out' } })).toBe('ignored');
  });

  it('allows with no history and denies after STOP, with reason and policy version', async () => {
    expect(await eligibility('marketing')).toMatchObject({ decision: 'allow', reason: 'No opt-out on record', policyVersion: CONSENT_POLICY_VERSION });

    await recordConsentEvent(pool, consentEvent('opted_out', 'all', '2026-12-06T10:00:00Z'));

    expect(await eligibility('transactional')).toMatchObject({ decision: 'deny', reason: 'Opted out (all) on 2026-12-06T10:00:00.000Z' });
  });

  it('lets START restore a global opt-out but keeps a DND marketing block', async () => {
    await recordConsentEvent(pool, consentEvent('opted_out', 'marketing', '2026-12-06T09:00:00Z'));
    await recordConsentEvent(pool, consentEvent('opted_out', 'all', '2026-12-06T10:00:00Z'));
    await recordConsentEvent(pool, consentEvent('opted_in', 'all', '2026-12-06T11:00:00Z'));

    expect((await eligibility('transactional')).decision).toBe('allow');
    expect(await eligibility('marketing')).toMatchObject({ decision: 'deny', reason: 'Opted out (marketing) on 2026-12-06T09:00:00.000Z' });
  });

  it('ignores events dated after the check and keeps tenants apart', async () => {
    await recordConsentEvent(pool, consentEvent('opted_out', 'all', '2026-12-07T10:00:00Z'));

    expect((await eligibility('service')).decision).toBe('allow');

    await recordConsentEvent(pool, consentEvent('opted_out', 'all', '2026-12-06T10:00:00Z'));
    expect((await eligibility('service', WORKSPACE_B)).decision).toBe('allow');
  });

  it('records consent through the publisher before passing the event on', async () => {
    const published: EventEnvelope[] = [];
    const publisher = createConsentRecordingPublisher({ publish: async (envelope) => void published.push(envelope) }, pool, createSilentLogger());

    await publisher.publish(consentEvent('opted_out', 'all', '2026-12-06T10:00:00Z'));

    expect(published).toHaveLength(1);
    expect((await eligibility('marketing')).decision).toBe('deny');
  });
});
