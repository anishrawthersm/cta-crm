// INSTRUCTIONS §5 hard limits for every external email, whatever sent it (campaign, sequence,
// command or digest): at most 20 a day from info@ counted together in India time, only to
// ListClean-verified addresses, never to a guessed address, and never from mail@.

export const CTA_SEND_RULES_VERSION = 'cta-send-rules-2026-12-17';

export type CtaSendRules = {
  cappedSenders: string[];
  dailyExternalCap: number;
  blockedSenders: string[];
  internalDomains: string[];
};

export const DEFAULT_CTA_SEND_RULES: CtaSendRules = {
  cappedSenders: ['info@centraltradeagency.co.in', 'info@centraltradeagency.com'],
  dailyExternalCap: 20,
  // mail@ is the read-only enquiry inbox that forwards to Stingo CRM.
  blockedSenders: ['mail@centraltradeagency.com', 'mail@centraltradeagency.co.in'],
  internalDomains: ['centraltradeagency.co.in', 'centraltradeagency.com'],
};

const readList = (value: string | undefined, fallback: string[]) => {
  if (value === undefined || value.trim() === '') return fallback;
  return value.split(',').map((entry) => entry.trim().toLowerCase()).filter(Boolean);
};

const readCap = (value: string | undefined) => {
  if (value === undefined || value.trim() === '') return DEFAULT_CTA_SEND_RULES.dailyExternalCap;
  const cap = Number(value);
  // An unreadable setting must not lift the cap; zero stops external mail from capped senders.
  return Number.isInteger(cap) && cap >= 0 ? cap : 0;
};

export const readCtaSendRules = (environment: Record<string, string | undefined>): CtaSendRules => ({
  cappedSenders: readList(environment.CTA_EMAIL_CAPPED_SENDERS, DEFAULT_CTA_SEND_RULES.cappedSenders),
  dailyExternalCap: readCap(environment.CTA_EMAIL_DAILY_EXTERNAL_CAP),
  blockedSenders: readList(environment.CTA_EMAIL_BLOCKED_SENDERS, DEFAULT_CTA_SEND_RULES.blockedSenders),
  internalDomains: readList(environment.CTA_EMAIL_INTERNAL_DOMAINS, DEFAULT_CTA_SEND_RULES.internalDomains),
});

const domainOf = (address: string) => address.trim().toLowerCase().split('@')[1] ?? '';

export const isExternalRecipient = (recipient: string, rules: CtaSendRules) => !rules.internalDomains.includes(domainOf(recipient));

export const isCappedSender = (fromAddress: string, rules: CtaSendRules) => rules.cappedSenders.includes(fromAddress.trim().toLowerCase());

export const isBlockedSender = (fromAddress: string, rules: CtaSendRules) => rules.blockedSenders.includes(fromAddress.trim().toLowerCase());

export const VERIFICATION_STATUSES = ['valid', 'risky', 'invalid', 'unknown', 'unverified'] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];
export type VerificationEvidence = { status: VerificationStatus; guessed: boolean };

export type RecipientRefusal = 'recipient_guessed' | 'recipient_not_verified' | `recipient_verification_${Exclude<VerificationStatus, 'valid' | 'unverified'>}`;

export const judgeExternalRecipient = (evidence: VerificationEvidence | undefined): RecipientRefusal | undefined => {
  if (evidence?.guessed === true) return 'recipient_guessed';
  if (evidence === undefined || evidence.status === 'unverified') return 'recipient_not_verified';
  if (evidence.status !== 'valid') return `recipient_verification_${evidence.status}`;
  return undefined;
};

const IST_OFFSET_MS = 330 * 60_000;

// Midnight Asia/Kolkata (UTC+5:30, no DST): the day boundary for every daily cap.
export const nextIstMidnight = (now: Date): Date => {
  const local = new Date(now.getTime() + IST_OFFSET_MS);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + 1) - IST_OFFSET_MS);
};

export const istDayStart = (now: Date): Date => new Date(nextIstMidnight(now).getTime() - 86_400_000);

export type CapDecision = { kind: 'send' } | { kind: 'defer'; until: Date; reason: 'cta_daily_cap_reached' };

// Mail over the cap waits for the next India day; it is never dropped.
export const decideCtaCap = (sentToday: number, rules: CtaSendRules, now: Date): CapDecision =>
  sentToday >= rules.dailyExternalCap ? { kind: 'defer', until: nextIstMidnight(now), reason: 'cta_daily_cap_reached' } : { kind: 'send' };
