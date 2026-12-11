import { CTA_BUSINESS_CALENDAR, parseHolidays, type BusinessCalendar } from 'src/domain/sla-clock';

export const readServiceCalendar = (environment: Record<string, string | undefined> = process.env): BusinessCalendar => ({
  ...CTA_BUSINESS_CALENDAR,
  holidays: parseHolidays(environment.CTA_SERVICE_HOLIDAYS),
});
