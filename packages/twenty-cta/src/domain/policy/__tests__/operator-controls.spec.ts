import { describe, expect, it } from 'vitest';

import {
  applyPause,
  applyResume,
  applySettingsChange,
  DEFAULT_OPERATOR_SETTINGS,
  diffSettings,
  effectiveEmailCap,
  findBlockingPause,
  pauseReason,
  pauseRequestSchema,
  settingsChangeSchema,
} from '../operator-controls.js';

const AT = '2026-12-17T10:00:00.000Z';
const CONNECTION = '33333333-3333-4333-8333-333333333333';
const pause = (input: Record<string, unknown>) => {
  const { actor, ...rest } = pauseRequestSchema.parse({ reason: 'checking the list', actor: 'owner', ...input });
  return { ...rest, by: actor, at: AT };
};

describe('operator controls', () => {
  it('reads pause requests and refuses unknown channels, bad senders and a missing reason', () => {
    expect(pause({ scope: 'workspace' })).toMatchObject({ scope: 'workspace', target: null });
    expect(pause({ scope: 'sender', target: 'Info@Example.com' })).toMatchObject({ target: 'info@example.com' });
    expect(pause({ scope: 'sender', target: CONNECTION }).target).toBe(CONNECTION);
    expect(pauseRequestSchema.safeParse({ scope: 'channel', target: 'fax', reason: 'x', actor: 'owner' }).success).toBe(false);
    expect(pauseRequestSchema.safeParse({ scope: 'sender', target: 'not an address', reason: 'x', actor: 'owner' }).success).toBe(false);
    expect(pauseRequestSchema.safeParse({ scope: 'campaign', target: 'c1', actor: 'owner' }).success).toBe(false);
  });

  it('finds the widest pause that covers a send', () => {
    let settings = applyPause(DEFAULT_OPERATOR_SETTINGS, pause({ scope: 'campaign', target: 'dec-list' }));
    const email = { channel: 'email' as const, fromAddress: 'INFO@example.com', connectionId: CONNECTION, campaignId: 'dec-list' };

    expect(findBlockingPause(settings, email)?.scope).toBe('campaign');
    expect(findBlockingPause(settings, { ...email, campaignId: 'other' })).toBeUndefined();
    expect(findBlockingPause(settings, { ...email, campaignId: null })).toBeUndefined();

    settings = applyPause(settings, pause({ scope: 'sender', target: 'info@example.com' }));
    expect(findBlockingPause(settings, email)?.scope).toBe('sender');
    settings = applyPause(settings, pause({ scope: 'channel', target: 'whatsapp' }));
    expect(findBlockingPause(settings, { channel: 'whatsapp', connectionId: 'x' })?.scope).toBe('channel');
    expect(findBlockingPause(settings, { channel: 'sms', connectionId: 'x' })).toBeUndefined();
    settings = applyPause(settings, pause({ scope: 'workspace' }));
    const found = findBlockingPause(settings, { channel: 'sms', connectionId: 'x' });
    expect(found === undefined ? undefined : pauseReason(found)).toBe('paused_workspace');
  });

  it('keeps the first pause of a target and resumes only that target', () => {
    const first = applyPause(DEFAULT_OPERATOR_SETTINGS, pause({ scope: 'channel', target: 'email', reason: 'first' }));
    expect(applyPause(first, pause({ scope: 'channel', target: 'email', reason: 'second' }))).toBe(first);

    const both = applyPause(first, pause({ scope: 'channel', target: 'sms' }));
    expect(applyResume(both, { scope: 'channel', target: 'email' }).pauses.map((entry) => entry.target)).toEqual(['sms']);
  });

  it('lets the run-time cap lower the environment cap but never lift it', () => {
    expect(effectiveEmailCap(20, DEFAULT_OPERATOR_SETTINGS)).toBe(20);
    expect(effectiveEmailCap(20, { ...DEFAULT_OPERATOR_SETTINGS, emailDailyExternalCap: 5 })).toBe(5);
    expect(effectiveEmailCap(20, { ...DEFAULT_OPERATOR_SETTINGS, emailDailyExternalCap: 50 })).toBe(20);
    expect(settingsChangeSchema.safeParse({ emailDailyExternalCap: -1 }).success).toBe(false);
    expect(settingsChangeSchema.safeParse({ pauses: [] }).success).toBe(false);
  });

  it('shows a change as old and new values', () => {
    const before = applyPause(DEFAULT_OPERATOR_SETTINGS, pause({ scope: 'campaign', target: 'c1' }));
    const after = applyPause(applyResume(applySettingsChange(before, { emailDailyExternalCap: 10 }), { scope: 'campaign', target: 'c1' }), pause({ scope: 'workspace', reason: 'audit' }));

    expect(diffSettings(before, after)).toEqual([
      { path: 'emailDailyExternalCap', from: null, to: 10 },
      { path: 'pauses.campaign:c1', from: { reason: 'checking the list', by: 'owner', at: AT }, to: null },
      { path: 'pauses.workspace', from: null, to: { reason: 'audit', by: 'owner', at: AT } },
    ]);
    expect(diffSettings(after, after)).toEqual([]);
  });
});
