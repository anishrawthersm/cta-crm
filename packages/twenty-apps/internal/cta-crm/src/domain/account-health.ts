import { accountGroupLabels } from './account-hierarchy';
import type { CrmRecord } from './crm-gateway.type';
import type { HealthBand } from './crm-values';
import { isOpen } from './pipeline-forecast';

// Spec R-2.2-4 / R-2.2-9: account health from defined signals, stored with when it was worked out.
// Guide: docs/cta/guides/account-hierarchy.md. Change a weight or a rule here and in the guide.

const DAY_MS = 24 * 60 * 60 * 1000;
export const HEALTH_RULES_VERSION = 'health-2026-12-17';
export const STALE_AFTER_HOURS = 36;
const CLOSED_CASE_STATUSES = ['RESOLVED', 'CLOSED'];
const FOLLOW_UP_DUE_DAYS = 7;
const RENEWAL_SOON_DAYS = 14;

export type HealthSignalKey = 'LAST_INTERACTION' | 'SERVICE_CASES' | 'QUOTE_WIN_RATE' | 'OVERDUE_FOLLOW_UPS' | 'RENEWAL_DUE';

export const HEALTH_SIGNALS: readonly { key: HealthSignalKey; weight: number; definition: string }[] = [
  { key: 'LAST_INTERACTION', weight: 30, definition: 'Days since the last activity, enquiry or sent quotation: full marks up to 14 days, none from 90 days, straight line between; no touch at all scores 0' },
  { key: 'SERVICE_CASES', weight: 25, definition: 'Open service cases: start at 1, take 0.2 for each open case and a further 0.3 for each open case with an SLA breach, never below 0' },
  { key: 'QUOTE_WIN_RATE', weight: 20, definition: 'Quotations won ÷ (won + lost) decided in the last 12 months; left out until at least 2 are decided' },
  { key: 'OVERDUE_FOLLOW_UPS', weight: 15, definition: 'Quotations still Sent more than 7 days after sending: start at 1, take 0.5 for each, never below 0' },
  { key: 'RENEWAL_DUE', weight: 10, definition: 'Open reorder deals: 1 when none is due within 14 days, 0.5 when one is, 0 when one is past its date; left out when there is no open reorder deal' },
];

export const HEALTH_BAND_FLOORS: readonly [HealthBand, number][] = [
  ['HEALTHY', 70],
  ['WATCH', 40],
  ['AT_RISK', 0],
];

export const bandFor = (score: number): HealthBand => (HEALTH_BAND_FLOORS.find(([, floor]) => score >= floor) as [HealthBand, number])[0];

export type HealthSignalReading = { key: HealthSignalKey; weight: number; applies: boolean; reading: string; fraction: number | null; points: number | null };

export type AccountHealth = { companyId: string; score: number; band: HealthBand; signals: HealthSignalReading[]; computedAt: string; rulesVersion: string };

export type HealthData = {
  interactions: readonly CrmRecord[];
  enquiries: readonly CrmRecord[];
  quotations: readonly CrmRecord[];
  serviceCases: readonly CrmRecord[];
  opportunities: readonly CrmRecord[];
};

const timeOf = (value: unknown) => (typeof value === 'string' && value !== '' ? new Date(value).getTime() : Number.NaN);
const clamp = (value: number) => Math.min(1, Math.max(0, value));
const quotationBuyer = (quotation: CrmRecord) => (quotation.enquiry as { buyerId?: unknown } | null | undefined)?.buyerId ?? quotation.buyerId;

export const computeAccountHealth = (companyId: string, data: HealthData, now: Date): AccountHealth => {
  const nowTime = now.getTime();
  const enquiries = data.enquiries.filter((enquiry) => enquiry.buyerId === companyId);
  const quotations = data.quotations.filter((quotation) => quotationBuyer(quotation) === companyId);

  const touches = [
    ...data.interactions.filter((interaction) => interaction.companyId === companyId).map((interaction) => timeOf(interaction.occurredAt ?? interaction.createdAt)),
    ...enquiries.map((enquiry) => timeOf(enquiry.receivedAt ?? enquiry.createdAt)),
    ...quotations.map((quotation) => timeOf(quotation.sentAt)),
  ].filter((time) => Number.isFinite(time) && time <= nowTime);
  const lastTouch = touches.length === 0 ? undefined : Math.max(...touches);
  const daysSince = lastTouch === undefined ? undefined : Math.floor((nowTime - lastTouch) / DAY_MS);
  const recency: Omit<HealthSignalReading, 'key' | 'weight' | 'points'> = {
    applies: true,
    reading: daysSince === undefined ? 'no activity on record' : `${daysSince} days since last touch`,
    fraction: daysSince === undefined ? 0 : clamp((90 - daysSince) / (90 - 14)),
  };

  const openCases = data.serviceCases.filter((serviceCase) => serviceCase.companyId === companyId && !CLOSED_CASE_STATUSES.includes(String(serviceCase.status)));
  const breached = openCases.filter((serviceCase) => serviceCase.slaBreach !== undefined && serviceCase.slaBreach !== null && serviceCase.slaBreach !== 'NONE');
  const service = { applies: true, reading: `${openCases.length} open cases, ${breached.length} past SLA`, fraction: clamp(1 - 0.2 * openCases.length - 0.3 * breached.length) };

  const yearAgo = nowTime - 365 * DAY_MS;
  const decided = quotations.filter((quotation) => ['WON', 'LOST'].includes(String(quotation.status)) && timeOf(quotation.decidedAt ?? quotation.sentAt) >= yearAgo);
  const wins = decided.filter((quotation) => quotation.status === 'WON').length;
  const winRate =
    decided.length < 2
      ? { applies: false, reading: `${decided.length} quotations decided in 12 months; too few to judge`, fraction: null }
      : { applies: true, reading: `${wins} won of ${decided.length} decided in 12 months`, fraction: wins / decided.length };

  const overdue = quotations.filter((quotation) => quotation.status === 'SENT' && nowTime - timeOf(quotation.sentAt) > FOLLOW_UP_DUE_DAYS * DAY_MS);
  const followUps = { applies: true, reading: `${overdue.length} sent quotations unanswered after ${FOLLOW_UP_DUE_DAYS} days`, fraction: clamp(1 - 0.5 * overdue.length) };

  const renewals = data.opportunities.filter((deal) => deal.companyId === companyId && isOpen(deal) && String(deal.sourceEnquiryKey ?? '').startsWith('renewal:'));
  const renewalDue = renewals.map((deal) => timeOf(deal.closeDate)).filter(Number.isFinite);
  const pastDue = renewalDue.filter((time) => time < nowTime).length;
  const soon = renewalDue.filter((time) => time >= nowTime && time - nowTime <= RENEWAL_SOON_DAYS * DAY_MS).length;
  const renewal =
    renewals.length === 0
      ? { applies: false, reading: 'no open reorder deal', fraction: null }
      : { applies: true, reading: pastDue > 0 ? `${pastDue} reorder past its date` : soon > 0 ? `${soon} reorder due within ${RENEWAL_SOON_DAYS} days` : 'reorder not yet due', fraction: pastDue > 0 ? 0 : soon > 0 ? 0.5 : 1 };

  const readings: Record<HealthSignalKey, Omit<HealthSignalReading, 'key' | 'weight' | 'points'>> = {
    LAST_INTERACTION: recency,
    SERVICE_CASES: service,
    QUOTE_WIN_RATE: winRate,
    OVERDUE_FOLLOW_UPS: followUps,
    RENEWAL_DUE: renewal,
  };
  const signals = HEALTH_SIGNALS.map(({ key, weight }) => {
    const reading = readings[key];
    return { key, weight, ...reading, points: reading.applies && reading.fraction !== null ? weight * reading.fraction : null };
  });
  // Signals that do not apply are left out and the rest scaled back to 100.
  const appliedWeight = signals.reduce((sum, signal) => sum + (signal.points === null ? 0 : signal.weight), 0);
  const score = appliedWeight === 0 ? 0 : Math.round((100 * signals.reduce((sum, signal) => sum + (signal.points ?? 0), 0)) / appliedWeight);

  return { companyId, score, band: bandFor(score), signals, computedAt: now.toISOString(), rulesVersion: HEALTH_RULES_VERSION };
};

export const healthFreshness = (computedAt: unknown, now: Date) => {
  const time = timeOf(computedAt);
  if (!Number.isFinite(time)) return { ageHours: null, stale: true };
  const ageHours = Math.floor((now.getTime() - time) / 3_600_000);
  return { ageHours, stale: ageHours > STALE_AFTER_HOURS };
};

export type HealthUpdate = { companyId: string; name: string; patch: Record<string, unknown>; health: AccountHealth; fellIntoAtRisk: boolean };

// One patch per company: the score always (so its time shows freshness), the band history when
// the band moves, and the group label when the hierarchy changed it.
export const planHealthUpdates = (companies: readonly CrmRecord[], data: HealthData, now: Date, onlyCompanyId?: string): HealthUpdate[] => {
  const groupLabels = accountGroupLabels(companies);
  return companies
    .filter((company) => onlyCompanyId === undefined || company.id === onlyCompanyId)
    .map((company) => {
      const health = computeAccountHealth(company.id, data, now);
      const previousBand = typeof company.healthBand === 'string' && company.healthBand !== '' ? company.healthBand : null;
      const patch: Record<string, unknown> = {
        healthScore: health.score,
        healthBand: health.band,
        healthSignals: { rulesVersion: health.rulesVersion, computedAt: health.computedAt, signals: health.signals },
        healthComputedAt: health.computedAt,
      };
      if (previousBand !== health.band) {
        patch.healthPreviousBand = previousBand;
        patch.healthBandChangedAt = health.computedAt;
      }
      const label = groupLabels.get(company.id) ?? null;
      if ((company.accountGroup === '' ? null : (company.accountGroup ?? null)) !== label) patch.accountGroup = label;
      return { companyId: company.id, name: String(company.name ?? company.id), patch, health, fellIntoAtRisk: previousBand !== null && previousBand !== 'AT_RISK' && health.band === 'AT_RISK' };
    });
};

export type AtRiskAccount = { companyId: string; name: string; score: number; reasons: string[] };

// For the daily digest: companies whose band moved into At risk in the last 24 hours. A first
// computation has no earlier band, so it does not count as a fall.
export const recentlyAtRisk = (companies: readonly CrmRecord[], now: Date): AtRiskAccount[] =>
  companies
    .filter(
      (company) =>
        company.healthBand === 'AT_RISK' &&
        typeof company.healthPreviousBand === 'string' &&
        company.healthPreviousBand !== 'AT_RISK' &&
        now.getTime() - timeOf(company.healthBandChangedAt) <= DAY_MS,
    )
    .map((company) => {
      const signals = ((company.healthSignals as { signals?: HealthSignalReading[] } | null)?.signals ?? []).filter((signal) => signal.points !== null && signal.fraction !== null && signal.fraction < 1);
      const weakest = [...signals].sort((left, right) => (right.weight - (right.points ?? 0)) - (left.weight - (left.points ?? 0))).slice(0, 2);
      return { companyId: company.id, name: String(company.name ?? company.id), score: Number(company.healthScore ?? 0), reasons: weakest.map((signal) => signal.reading) };
    })
    .sort((left, right) => left.score - right.score);
