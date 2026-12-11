import { addBusinessMinutes, businessMinutesBetween, CTA_BUSINESS_CALENDAR, type BusinessCalendar } from './sla-clock';
import { isBlank, type TransitionPolicy } from './transition-policy';

export type CasePriority = 'URGENT' | 'HIGH' | 'NORMAL' | 'LOW';

// Business minutes. Published policy: the clock pauses only while waiting on the customer.
export const SLA_POLICY_VERSION = 'sla-2026-12-07';
export const SLA_TARGETS: Record<CasePriority, { firstResponse: number; resolution: number }> = {
  URGENT: { firstResponse: 60, resolution: 480 },
  HIGH: { firstResponse: 240, resolution: 1080 },
  NORMAL: { firstResponse: 540, resolution: 2700 },
  LOW: { firstResponse: 1080, resolution: 5400 },
};

const priorityOf = (record: Record<string, unknown>): CasePriority =>
  (['URGENT', 'HIGH', 'NORMAL', 'LOW'] as const).find((priority) => priority === record.priority) ?? 'NORMAL';

export const initialDueDates = (priority: CasePriority, openedAt: Date, calendar: BusinessCalendar = CTA_BUSINESS_CALENDAR) => ({
  firstResponseDueAt: addBusinessMinutes(openedAt, SLA_TARGETS[priority].firstResponse, calendar).toISOString(),
  resolutionDueAt: addBusinessMinutes(openedAt, SLA_TARGETS[priority].resolution, calendar).toISOString(),
});

const shift = (value: unknown, minutes: number, calendar: BusinessCalendar) =>
  typeof value === 'string' ? addBusinessMinutes(new Date(value), minutes, calendar).toISOString() : value;

// Leaving WAITING_ON_CUSTOMER moves both due dates by the paused business time.
const resumeClock = (record: Record<string, unknown>, now: Date, calendar: BusinessCalendar) => {
  if (typeof record.slaPausedAt !== 'string') return {};
  const paused = businessMinutesBetween(new Date(record.slaPausedAt), now, calendar);

  return {
    slaPausedAt: null,
    slaPausedMinutes: Number(record.slaPausedMinutes ?? 0) + paused,
    ...(isBlank(record.firstRespondedAt) ? { firstResponseDueAt: shift(record.firstResponseDueAt, paused, calendar) } : {}),
    resolutionDueAt: shift(record.resolutionDueAt, paused, calendar),
  };
};

const firstResponse = (record: Record<string, unknown>, now: Date) => (isBlank(record.firstRespondedAt) ? { firstRespondedAt: now.toISOString() } : {});

export const createCaseTransitionPolicy = (calendar: BusinessCalendar = CTA_BUSINESS_CALENDAR): TransitionPolicy => ({
  objectName: 'serviceCase',
  stageField: 'status',
  versionField: 'stageVersion',
  rulesVersion: SLA_POLICY_VERSION,
  rules: [
    { from: ['NEW'], to: 'OPEN', missingFields: (record) => (isBlank(record.assignedTo) ? ['assignedTo'] : []) },
    // Replying to the customer and waiting for them is the first response.
    { from: ['NEW', 'OPEN'], to: 'WAITING_ON_CUSTOMER', patch: (record, _input, now) => ({ ...firstResponse(record, now), slaPausedAt: now.toISOString() }) },
    { from: ['WAITING_ON_CUSTOMER'], to: 'OPEN', patch: (record, _input, now) => resumeClock(record, now, calendar) },
    {
      from: ['NEW', 'OPEN', 'WAITING_ON_CUSTOMER'],
      to: 'RESOLVED',
      missingFields: (record) => (isBlank(record.resolutionCode) ? ['resolutionCode'] : []),
      patch: (record, _input, now) => {
        const resolved = { ...resumeClock(record, now, calendar), ...firstResponse(record, now), resolvedAt: now.toISOString() };
        // Recorded here too, so a breach between two SLA sweeps is not lost.
        return { ...resolved, slaBreach: worseBreach(record.slaBreach, evaluateSla({ ...record, ...resolved }, now, calendar)) };
      },
    },
    { from: ['RESOLVED'], to: 'CLOSED', patch: (_record, _input, now) => ({ closedAt: now.toISOString() }) },
    {
      from: ['RESOLVED', 'CLOSED'],
      to: 'OPEN',
      missingFields: (_record, input) => (input.reason?.trim() ? [] : ['reason']),
      // A reopened case gets a fresh resolution target; the earlier breach stays on record.
      patch: (record, _input, now) => ({
        reopenCount: Number(record.reopenCount ?? 0) + 1,
        resolvedAt: null,
        closedAt: null,
        resolutionCode: null,
        resolutionDueAt: addBusinessMinutes(now, SLA_TARGETS[priorityOf(record)].resolution, calendar).toISOString(),
      }),
    },
  ],
});

export type SlaBreach = 'NONE' | 'FIRST_RESPONSE' | 'RESOLUTION' | 'BOTH';

// A breach is never cleared by later events.
export const worseBreach = (previous: unknown, next: SlaBreach): SlaBreach => {
  const had = (kind: 'FIRST_RESPONSE' | 'RESOLUTION') => previous === kind || previous === 'BOTH' || next === kind || next === 'BOTH';
  return had('FIRST_RESPONSE') && had('RESOLUTION') ? 'BOTH' : had('FIRST_RESPONSE') ? 'FIRST_RESPONSE' : had('RESOLUTION') ? 'RESOLUTION' : 'NONE';
};

// While paused, due dates are read as shifted by the pause so far; after resume they are already moved.
export const evaluateSla = (record: Record<string, unknown>, now: Date, calendar: BusinessCalendar = CTA_BUSINESS_CALENDAR): SlaBreach => {
  const pausedSoFar = typeof record.slaPausedAt === 'string' ? businessMinutesBetween(new Date(record.slaPausedAt), now, calendar) : 0;
  const overdue = (due: unknown, doneAt: unknown, pauseApplies: boolean) => {
    if (typeof due !== 'string') return false;
    const effectiveDue = pauseApplies && pausedSoFar > 0 ? addBusinessMinutes(new Date(due), pausedSoFar, calendar) : new Date(due);
    return typeof doneAt === 'string' ? new Date(doneAt) > effectiveDue : now > effectiveDue;
  };
  const firstResponseLate = overdue(record.firstResponseDueAt, record.firstRespondedAt, isBlank(record.firstRespondedAt));
  const resolutionLate = overdue(record.resolutionDueAt, record.resolvedAt, isBlank(record.resolvedAt));

  return firstResponseLate && resolutionLate ? 'BOTH' : firstResponseLate ? 'FIRST_RESPONSE' : resolutionLate ? 'RESOLUTION' : 'NONE';
};
