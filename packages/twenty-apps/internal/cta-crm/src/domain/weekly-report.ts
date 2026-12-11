import type { CrmRecord } from './crm-gateway.type';
import { quoteValueInr } from './quote-approval-threshold';

const DAY_MS = 24 * 60 * 60 * 1000;
const OPEN_QUOTE_STATUSES = ['PENDING_APPROVAL', 'APPROVED', 'SENT'];
const OPEN_ENQUIRY_STATUSES = ['NEW', 'QUALIFIED', 'QUOTED'];

export type WeeklyReportInput = { now: Date; enquiries: CrmRecord[]; quotations: CrmRecord[]; fxRatesToInr: Readonly<Record<string, number>> };

export type WeeklyReportFigures = {
  periodStart: string;
  periodEnd: string;
  enquiries: { received: number; bySource: Record<string, number>; byClassification: Record<string, number>; escalations: number; duplicates: number };
  conversion: { cohort: number; quotedOrConverted: number; rate: number | null };
  quotations: { sent: number; won: number; lost: number; expired: number; wonValueInr: number; lostValueInr: number; winRate: number | null; lostReasons: Record<string, number> };
  pipeline: { open: number; valueInr: number; unvalued: number; byStatus: Record<string, { count: number; valueInr: number }> };
  owners: Record<string, number>;
};

const inPeriod = (value: unknown, start: number, end: number) => {
  if (typeof value !== 'string') return false;
  const time = new Date(value).getTime();
  return time >= start && time < end;
};
const count = (target: Record<string, number>, key: string) => {
  target[key] = (target[key] ?? 0) + 1;
};
const label = (value: unknown, fallback: string) => (typeof value === 'string' && value.trim() !== '' ? value.trim() : fallback);
const inr = (value: number) => `₹${Math.round(value).toLocaleString('en-IN')}`;
const percent = (value: number | null) => (value === null ? 'n/a' : `${Math.round(value * 100)} %`);

// Spec R-1-1 manager view and AC-16: funnel, win/loss and pipeline for the last seven days, with
// non-INR quotes valued at the rates set on the day the report runs.
export const buildWeeklyFigures = ({ now, enquiries, quotations, fxRatesToInr }: WeeklyReportInput): WeeklyReportFigures => {
  const end = now.getTime();
  const start = end - 7 * DAY_MS;
  const received = enquiries.filter((enquiry) => inPeriod(enquiry.receivedAt ?? enquiry.createdAt, start, end));
  const bySource: Record<string, number> = {};
  const byClassification: Record<string, number> = {};

  for (const enquiry of received) {
    count(bySource, label(enquiry.source, 'UNKNOWN'));
    count(byClassification, label(enquiry.classification, 'UNCLASSIFIED'));
  }

  // Conversion looks at enquiries received 8–37 days ago, so each has had at least a week to move.
  const cohort = enquiries.filter(
    (enquiry) => inPeriod(enquiry.receivedAt ?? enquiry.createdAt, end - 37 * DAY_MS, start - DAY_MS) && !['DUPLICATE', 'DISQUALIFIED'].includes(String(enquiry.status)) && enquiry.classification !== 'ESCALATE',
  );
  const moved = cohort.filter((enquiry) => ['QUOTED', 'CONVERTED'].includes(String(enquiry.status))).length;

  const decided = quotations.filter((quotation) => inPeriod(quotation.decidedAt, start, end));
  const won = decided.filter((quotation) => quotation.status === 'WON');
  const lost = decided.filter((quotation) => quotation.status === 'LOST');
  const lostReasons: Record<string, number> = {};
  for (const quotation of lost) count(lostReasons, label(quotation.lostReason, 'No reason given'));
  const valueOf = (items: CrmRecord[]) => items.reduce((sum, quotation) => sum + (quoteValueInr(quotation, fxRatesToInr) ?? 0), 0);

  const open = quotations.filter((quotation) => OPEN_QUOTE_STATUSES.includes(String(quotation.status)));
  const byStatus: Record<string, { count: number; valueInr: number }> = {};
  let unvalued = 0;
  for (const quotation of open) {
    const status = String(quotation.status);
    const value = quoteValueInr(quotation, fxRatesToInr);
    if (value === undefined) unvalued += 1;
    byStatus[status] = { count: (byStatus[status]?.count ?? 0) + 1, valueInr: (byStatus[status]?.valueInr ?? 0) + (value ?? 0) };
  }

  const owners: Record<string, number> = {};
  for (const enquiry of enquiries.filter((candidate) => OPEN_ENQUIRY_STATUSES.includes(String(candidate.status)))) count(owners, label(enquiry.assignedTo, 'Unassigned'));

  return {
    periodStart: new Date(start).toISOString(),
    periodEnd: now.toISOString(),
    enquiries: {
      received: received.length,
      bySource,
      byClassification,
      escalations: received.filter((enquiry) => enquiry.classification === 'ESCALATE').length,
      duplicates: received.filter((enquiry) => enquiry.status === 'DUPLICATE').length,
    },
    conversion: { cohort: cohort.length, quotedOrConverted: moved, rate: cohort.length === 0 ? null : moved / cohort.length },
    quotations: {
      sent: quotations.filter((quotation) => inPeriod(quotation.sentAt, start, end)).length,
      won: won.length,
      lost: lost.length,
      expired: decided.filter((quotation) => quotation.status === 'EXPIRED').length,
      wonValueInr: valueOf(won),
      lostValueInr: valueOf(lost),
      winRate: won.length + lost.length === 0 ? null : won.length / (won.length + lost.length),
      lostReasons,
    },
    pipeline: { open: open.length, valueInr: Object.values(byStatus).reduce((sum, entry) => sum + entry.valueInr, 0), unvalued, byStatus },
    owners,
  };
};

const lines = (record: Record<string, number>, empty = 'None.') =>
  Object.keys(record).length === 0
    ? [empty]
    : Object.entries(record)
        .sort(([leftKey, left], [rightKey, right]) => right - left || leftKey.localeCompare(rightKey))
        .map(([key, value]) => `- ${key}: ${value}`);

export const buildWeeklyReport = (input: WeeklyReportInput) => {
  const figures = buildWeeklyFigures(input);
  const date = input.now.toISOString().slice(0, 10);
  const rates = Object.entries(input.fxRatesToInr).filter(([currency]) => currency !== 'INR');
  const markdown = [
    `# CTA weekly report to ${date}`,
    '',
    `## Enquiries received in the last 7 days (${figures.enquiries.received})`,
    `Escalations: ${figures.enquiries.escalations}. Duplicates: ${figures.enquiries.duplicates}.`,
    '### By source',
    ...lines(figures.enquiries.bySource),
    '### By classification',
    ...lines(figures.enquiries.byClassification),
    '',
    '## Conversion',
    `Of ${figures.conversion.cohort} enquiries received 8 to 37 days ago, ${figures.conversion.quotedOrConverted} were quoted or converted (${percent(figures.conversion.rate)}).`,
    '',
    '## Quotations this week',
    `Sent ${figures.quotations.sent}. Won ${figures.quotations.won} (${inr(figures.quotations.wonValueInr)}). Lost ${figures.quotations.lost} (${inr(figures.quotations.lostValueInr)}). Expired ${figures.quotations.expired}. Win rate ${percent(figures.quotations.winRate)}.`,
    '### Why quotes were lost',
    ...lines(figures.quotations.lostReasons),
    '',
    `## Open pipeline (${figures.pipeline.open} quotes, ${inr(figures.pipeline.valueInr)})`,
    ...(Object.keys(figures.pipeline.byStatus).length === 0 ? ['None.'] : Object.entries(figures.pipeline.byStatus).map(([status, entry]) => `- ${status}: ${entry.count} (${inr(entry.valueInr)})`)),
    ...(figures.pipeline.unvalued === 0 ? [] : [`${figures.pipeline.unvalued} open quotes have no price, quantity or exchange rate and are not valued.`]),
    '',
    '## Open enquiries by owner',
    ...lines(figures.owners),
    '',
    `_Values in INR. ${rates.length === 0 ? 'No exchange rates set, so only INR quotes are valued' : `Exchange rates as set on ${date}: ${rates.map(([currency, rate]) => `${currency} ${rate}`).join(', ')}`}._`,
  ].join('\n');

  return { title: `CTA weekly report to ${date}`, markdown, figures };
};
