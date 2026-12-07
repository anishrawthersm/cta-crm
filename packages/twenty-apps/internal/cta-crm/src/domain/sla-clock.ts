// Business-hours clock for service SLAs (spec §2.4). CTA runs on India Standard Time, which has
// no daylight saving, so a fixed offset is exact; a calendar in a DST zone would need tz data.
export type BusinessCalendar = {
  utcOffsetMinutes: number;
  // 0 = Sunday … 6 = Saturday.
  workingDays: readonly number[];
  startMinute: number;
  endMinute: number;
  // Local dates (YYYY-MM-DD) with no service hours.
  holidays: readonly string[];
};

// Assumption until Anish confirms office hours: Monday–Saturday, 09:30–18:30 IST.
export const CTA_BUSINESS_CALENDAR: BusinessCalendar = {
  utcOffsetMinutes: 330,
  workingDays: [1, 2, 3, 4, 5, 6],
  startMinute: 9 * 60 + 30,
  endMinute: 18 * 60 + 30,
  holidays: [],
};

const MINUTE = 60_000;
const DAY_MINUTES = 1440;

// Minutes since the Unix epoch on the local wall clock; arithmetic stays in whole minutes.
const toLocalMinutes = (date: Date, calendar: BusinessCalendar) => Math.floor(date.getTime() / MINUTE) + calendar.utcOffsetMinutes;
const fromLocalMinutes = (minutes: number, calendar: BusinessCalendar) => new Date((minutes - calendar.utcOffsetMinutes) * MINUTE);

const isWorkingDay = (dayIndex: number, calendar: BusinessCalendar) => {
  const date = new Date(dayIndex * DAY_MINUTES * MINUTE);
  return calendar.workingDays.includes(date.getUTCDay()) && !calendar.holidays.includes(date.toISOString().slice(0, 10));
};

export const addBusinessMinutes = (start: Date, minutes: number, calendar: BusinessCalendar = CTA_BUSINESS_CALENDAR): Date => {
  let cursor = toLocalMinutes(start, calendar);
  let remaining = Math.max(0, Math.round(minutes));

  for (let guard = 0; guard < 3660; guard += 1) {
    const day = Math.floor(cursor / DAY_MINUTES);
    const dayStart = day * DAY_MINUTES;

    if (isWorkingDay(day, calendar)) {
      const from = Math.max(cursor, dayStart + calendar.startMinute);
      const available = dayStart + calendar.endMinute - from;

      if (available > 0 && remaining <= available) {
        return fromLocalMinutes(from + remaining, calendar);
      }
      if (available > 0) remaining -= available;
    }
    cursor = dayStart + DAY_MINUTES;
  }

  throw new Error('Business calendar has no working time within ten years');
};

export const businessMinutesBetween = (from: Date, to: Date, calendar: BusinessCalendar = CTA_BUSINESS_CALENDAR): number => {
  let cursor = toLocalMinutes(from, calendar);
  const end = toLocalMinutes(to, calendar);
  let total = 0;

  while (cursor < end) {
    const day = Math.floor(cursor / DAY_MINUTES);
    const dayStart = day * DAY_MINUTES;

    if (isWorkingDay(day, calendar)) {
      const overlap = Math.min(end, dayStart + calendar.endMinute) - Math.max(cursor, dayStart + calendar.startMinute);
      if (overlap > 0) total += overlap;
    }
    cursor = dayStart + DAY_MINUTES;
  }

  return total;
};

export const parseHolidays = (value: string | undefined): string[] => {
  try {
    const parsed = JSON.parse(value ?? '[]') as unknown;
    return Array.isArray(parsed) ? parsed.filter((day): day is string => typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day)) : [];
  } catch {
    return [];
  }
};
