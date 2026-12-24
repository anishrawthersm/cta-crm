import { describe, expect, it } from 'vitest';

import type { EngineClient } from 'src/command/engine-client';
import { DEFAULT_QUOTE_POLICY_SETTINGS } from 'src/domain/quote-approval-threshold';
import { InMemoryCrmGateway } from 'src/domain/testing/in-memory-crm-gateway';

import { HEALTH_CHECKS, runHealthChecks } from '../health-checks';

const engine = (healthy: boolean): EngineClient => ({
  planCommand: async () => ({ status: 'unavailable', reason: 'off' }),
  readDocument: async () => ({ status: 'unavailable', reason: 'off' }),
  queueEmail: async () => ({ status: 'unavailable', reason: 'off' }),
  suppress: async () => ({ ok: false, reason: 'off' }),
  aiSpend: async () => ({ ok: false, reason: 'off' }),
  health: async () => (healthy
    ? { ok: true, report: { outboundEmailEnabled: false, testRecipientDomains: [], aiEnabled: false, payloadEncryption: false, adapters: ['test-channel', 'imap-mail', 'meta-whatsapp', 'telegram-bot'], connections: [{ adapterKey: 'imap-mail', state: 'connected', count: 1 }], deliveries: { cancelled: 2 }, receipts: {} } }
    : { ok: false, reason: 'engine_not_configured' }),
});

// Reading creates empty in-memory tables; only stored records count as writes.
const snapshot = (gateway: InMemoryCrmGateway) => JSON.stringify([...gateway.tables.entries()].filter(([, table]) => table.size > 0).map(([name, table]) => [name, [...table.values()]]));

describe('CRM health checks', () => {
  it('covers every function the dashboard promises', () => {
    expect(HEALTH_CHECKS.map((check) => check.key)).toEqual(['enquiry-intake', 'conversion', 'quotes', 'supplier-quotes', 'vendors', 'email', 'cases', 'messaging', 'sequences', 'erp', 'renewals', 'command-panel', 'mcp']);
  });

  it('runs every check against demo data without writing anything', async () => {
    const gateway = new InMemoryCrmGateway();
    gateway.seed('enquiry', { id: 'e1', name: 'Sami Labs — Ashwagandha', status: 'NEW', opportunityId: 'o1' });
    gateway.seed('sequence', { id: 's1', name: 'Bad sequence', steps: [{ id: 'a', type: 'branch', condition: 'replied', thenStepId: 'a', elseStepId: 'a' }] });
    const before = snapshot(gateway);

    const results = await runHealthChecks({ gateway, engine: engine(true), settings: DEFAULT_QUOTE_POLICY_SETTINGS, now: new Date('2026-12-07T06:00:00Z') });
    const byKey = Object.fromEntries(results.map((result) => [result.key, result]));

    expect(snapshot(gateway)).toBe(before);
    expect(results.filter((result) => result.status === 'fail')).toEqual([]);
    expect(byKey['enquiry-intake']?.message).toContain('500 kg');
    expect(byKey.conversion?.message).toContain('1 of 1 enquiry converted');
    expect(byKey.email?.message).toContain('OFF (safe default)');
    expect(byKey.messaging?.message).toContain('meta-whatsapp, telegram-bot');
    expect(byKey.sequences).toMatchObject({ status: 'warn', message: expect.stringContaining('Bad sequence') });
    expect(byKey['command-panel']?.message).toContain('AI is off');
  });

  it('shows engine-dependent checks as switched off when the engine is not connected', async () => {
    const results = await runHealthChecks({ gateway: new InMemoryCrmGateway(), engine: engine(false), settings: DEFAULT_QUOTE_POLICY_SETTINGS, now: new Date() }, 'email');
    expect(results).toEqual([expect.objectContaining({ key: 'email', status: 'off' })]);
  });
});
