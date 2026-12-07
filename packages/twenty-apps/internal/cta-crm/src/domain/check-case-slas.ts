import type { CrmGateway } from './crm-gateway.type';
import { evaluateSla, worseBreach } from './service-case-policy';
import { CTA_BUSINESS_CALENDAR, type BusinessCalendar } from './sla-clock';

export const ACTIVE_CASE_STATUSES = ['NEW', 'OPEN', 'WAITING_ON_CUSTOMER'] as const;

// Marks new breaches once and stamps the first escalation; never clears a breach.
export const checkCaseSlas = async (gateway: CrmGateway, now: Date = new Date(), calendar: BusinessCalendar = CTA_BUSINESS_CALENDAR) => {
  const result = { checked: 0, newlyBreached: 0, breachedCaseIds: [] as string[] };

  for (const status of ACTIVE_CASE_STATUSES) {
    for (const record of await gateway.listRecordsWhere('serviceCase', { status: { eq: status } }, 500)) {
      result.checked += 1;
      const breach = worseBreach(record.slaBreach, evaluateSla(record, now, calendar));

      if (breach !== 'NONE') result.breachedCaseIds.push(record.id);
      if (breach !== (record.slaBreach ?? 'NONE')) {
        result.newlyBreached += 1;
        await gateway.updateRecord('serviceCase', record.id, { slaBreach: breach, ...(record.escalatedAt ? {} : { escalatedAt: now.toISOString() }) });
      }
    }
  }

  return result;
};
