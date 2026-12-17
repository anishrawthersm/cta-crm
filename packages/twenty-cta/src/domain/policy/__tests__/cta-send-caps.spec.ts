import { describe, expect, it } from 'vitest';

import {
  decideCtaCap,
  DEFAULT_CTA_SEND_RULES,
  isBlockedSender,
  isCappedSender,
  isExternalRecipient,
  istDayStart,
  judgeExternalRecipient,
  readCtaSendRules,
} from '../cta-send-rules.js';

describe('CTA send rules (INSTRUCTIONS §5)', () => {
  it('defaults to 20 external emails a day from info@, mail@ never a sender', () => {
    const rules = readCtaSendRules({});

    expect(rules).toEqual(DEFAULT_CTA_SEND_RULES);
    expect(rules.dailyExternalCap).toBe(20);
    expect(isCappedSender('Info@CentralTradeAgency.co.in', rules)).toBe(true);
    expect(isCappedSender('sales@centraltradeagency.co.in', rules)).toBe(false);
    expect(isBlockedSender('mail@centraltradeagency.com', rules)).toBe(true);
  });

  it('reads the cap and the addresses from settings, and an unreadable cap stops capped mail', () => {
    const rules = readCtaSendRules({ CTA_EMAIL_DAILY_EXTERNAL_CAP: '5', CTA_EMAIL_CAPPED_SENDERS: 'info@example.com, news@example.com', CTA_EMAIL_INTERNAL_DOMAINS: 'example.org' });

    expect(rules).toMatchObject({ dailyExternalCap: 5, cappedSenders: ['info@example.com', 'news@example.com'], internalDomains: ['example.org'] });
    expect(readCtaSendRules({ CTA_EMAIL_DAILY_EXTERNAL_CAP: 'lots' }).dailyExternalCap).toBe(0);
    expect(readCtaSendRules({ CTA_EMAIL_DAILY_EXTERNAL_CAP: '-3' }).dailyExternalCap).toBe(0);
  });

  it('treats only CTA domains as internal', () => {
    expect(isExternalRecipient('anish@centraltradeagency.co.in', DEFAULT_CTA_SEND_RULES)).toBe(false);
    expect(isExternalRecipient('buyer@example.com', DEFAULT_CTA_SEND_RULES)).toBe(true);
    expect(isExternalRecipient('someone@centraltradeagency.co.in.example.com', DEFAULT_CTA_SEND_RULES)).toBe(true);
  });

  it('sends to external addresses only with a valid verification, never to a guessed one', () => {
    expect(judgeExternalRecipient(undefined)).toBe('recipient_not_verified');
    expect(judgeExternalRecipient({ status: 'unverified', guessed: false })).toBe('recipient_not_verified');
    expect(judgeExternalRecipient({ status: 'risky', guessed: false })).toBe('recipient_verification_risky');
    expect(judgeExternalRecipient({ status: 'invalid', guessed: false })).toBe('recipient_verification_invalid');
    expect(judgeExternalRecipient({ status: 'valid', guessed: true })).toBe('recipient_guessed');
    expect(judgeExternalRecipient({ status: 'valid', guessed: false })).toBeUndefined();
  });

  it('holds mail over the cap until the next India midnight', () => {
    const now = new Date('2026-12-17T17:00:00Z');

    expect(decideCtaCap(19, DEFAULT_CTA_SEND_RULES, now)).toEqual({ kind: 'send' });
    expect(decideCtaCap(20, DEFAULT_CTA_SEND_RULES, now)).toEqual({ kind: 'defer', until: new Date('2026-12-17T18:30:00Z'), reason: 'cta_daily_cap_reached' });
    // 19:00 UTC is already 00:30 on the 18th in India, so the day started at 18:30 UTC.
    expect(istDayStart(new Date('2026-12-17T19:00:00Z')).toISOString()).toBe('2026-12-17T18:30:00.000Z');
  });
});
