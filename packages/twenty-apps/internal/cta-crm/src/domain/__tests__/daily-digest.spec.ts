import { describe, expect, it } from 'vitest';

import { buildDailyDigest } from '../daily-digest';

const NOW = new Date('2026-12-06T02:45:00Z');

describe('buildDailyDigest', () => {
  it('lists escalations, recent enquiries by classification, ranked follow-ups and drafts', () => {
    const digest = buildDailyDigest({
      now: NOW,
      newEnquiries: [
        { id: 'e1', name: 'Bacopa 500 kg', classification: 'ENQUIRY', quantityKg: 500, destination: 'Hamburg', source: 'EMAIL', status: 'NEW', createdAt: '2026-12-05T20:00:00Z' },
        { id: 'e2', name: 'Moringa', classification: 'QTY_UNSTATED', status: 'NEW', source: 'INDIAMART', createdAt: '2026-12-05T10:00:00Z' },
        { id: 'e3', name: 'Escalation required – see the original email', classification: 'ESCALATE', status: 'NEW', createdAt: '2026-12-01T10:00:00Z' },
        { id: 'e4', name: 'Old enquiry', classification: 'ENQUIRY', status: 'NEW', createdAt: '2026-11-20T10:00:00Z' },
      ],
      sentQuotations: [
        { id: 'q1', name: 'Q-1', followUpScore: 1.2, followUpReason: 'sent 20 d ago' },
        { id: 'q2', name: 'Q-2', followUpScore: 4.8, followUpReason: 'sent 5 d ago, tier A' },
        { id: 'q3', name: 'Q-3' },
      ],
      draftQuotations: [{ id: 'd1', name: 'Q-20261206-abc' }],
    });

    expect(digest.title).toBe('CTA daily digest 2026-12-06');
    expect(digest.counts).toEqual({ escalations: 1, newEnquiries: 2, followUps: 2, drafts: 1, atRiskAccounts: 0, expiringDocuments: 0, productsMissingDocuments: 0 });
    expect(digest.markdown).toContain('## Escalations for Anish (1)\n- Escalation required – see the original email (enquiry e3); do not reply, handle personally');
    expect(digest.markdown).toContain('### ENQUIRY (1)\n- Bacopa 500 kg · 500 kg · Hamburg · EMAIL · NEW');
    expect(digest.markdown).toContain('### QTY_UNSTATED (1)\n- Moringa · qty ? · – · INDIAMART · NEW');
    expect(digest.markdown).not.toContain('Old enquiry');
    expect(digest.markdown.indexOf('Q-2')).toBeLessThan(digest.markdown.indexOf('Q-1'));
    expect(digest.markdown).toContain('## Draft quotations waiting for review (1)\n- Q-20261206-abc');
  });

  it('says None for empty sections', () => {
    const digest = buildDailyDigest({ now: NOW, newEnquiries: [], sentQuotations: [], draftQuotations: [] });

    expect(digest.markdown.match(/None\./g)).toHaveLength(7);
  });
});
