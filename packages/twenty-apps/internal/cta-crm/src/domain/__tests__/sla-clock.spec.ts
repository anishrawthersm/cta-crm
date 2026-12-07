import { describe, expect, it } from 'vitest';

import { addBusinessMinutes, businessMinutesBetween, CTA_BUSINESS_CALENDAR, parseHolidays } from '../sla-clock';

// IST = UTC+5:30. 2026-12-07 is a Monday.
const ist = (local: string) => new Date(`${local}+05:30`);

describe('business-hours SLA clock (IST, Mon–Sat 09:30–18:30)', () => {
  it('counts only working time, starting at opening when created before hours', () => {
    expect(addBusinessMinutes(ist('2026-12-07T08:00:00'), 60)).toEqual(ist('2026-12-07T10:30:00'));
    expect(addBusinessMinutes(ist('2026-12-07T18:00:00'), 60)).toEqual(ist('2026-12-08T10:00:00'));
  });

  it('skips Sunday and configured holidays', () => {
    expect(addBusinessMinutes(ist('2026-12-12T18:00:00'), 60)).toEqual(ist('2026-12-14T10:00:00'));
    const calendar = { ...CTA_BUSINESS_CALENDAR, holidays: ['2026-12-14'] };
    expect(addBusinessMinutes(ist('2026-12-12T18:00:00'), 60, calendar)).toEqual(ist('2026-12-15T10:00:00'));
  });

  it('measures business minutes between two instants, and is the inverse of adding', () => {
    expect(businessMinutesBetween(ist('2026-12-07T17:30:00'), ist('2026-12-08T10:30:00'))).toBe(120);
    const start = ist('2026-12-11T15:12:00');
    expect(businessMinutesBetween(start, addBusinessMinutes(start, 2700))).toBe(2700);
  });

  it('reads holidays from the application variable and ignores bad entries', () => {
    expect(parseHolidays('["2027-01-26", "26/01/2027", 5]')).toEqual(['2027-01-26']);
    expect(parseHolidays('not json')).toEqual([]);
  });
});
