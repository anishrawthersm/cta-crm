import type { CrmGateway, CrmObjectName, CrmRecord } from 'src/domain/crm-gateway.type';

export type Resolution = { kind: 'found'; record: CrmRecord } | { kind: 'none' } | { kind: 'many'; options: CrmRecord[] };

const personName = (record: CrmRecord) => {
  const name = record.name as { firstName?: string; lastName?: string } | string | undefined;
  return typeof name === 'string' ? name : `${name?.firstName ?? ''} ${name?.lastName ?? ''}`.trim();
};

export const recordLabel = (record: CrmRecord): string =>
  typeof record.name === 'string' ? record.name : personName(record) || String((record.emails as { primaryEmail?: string } | undefined)?.primaryEmail ?? record.id);

// "Sami", "sami labs", "SAMI LABS PVT LTD" all find the same company; an exact match wins over
// partial ones. Several partial matches come back as options so the owner picks, never a guess.
export const resolveByName = async (gateway: CrmGateway, objectName: CrmObjectName, phrase: string, field = 'name'): Promise<Resolution> => {
  const cleaned = phrase.trim().replace(/^(the|my)\s+/i, '').replace(/\s+(pvt\.?|private)?\s*(ltd\.?|limited|gmbh|llc|inc\.?)$/i, '');
  if (cleaned.length < 2) return { kind: 'none' };

  const candidates = await gateway.searchRecords(objectName, field, cleaned, 10);
  const exact = candidates.filter((record) => recordLabel(record).toLowerCase() === phrase.trim().toLowerCase());
  const pool = exact.length > 0 ? exact : candidates;

  return pool.length === 0 ? { kind: 'none' } : pool.length === 1 ? { kind: 'found', record: pool[0] as CrmRecord } : { kind: 'many', options: pool.slice(0, 5) };
};

export const resolvePerson = async (gateway: CrmGateway, phrase: string): Promise<Resolution> => {
  if (phrase.includes('@')) {
    const person = await gateway.findOneBy('person', 'emails.primaryEmail', phrase.trim().toLowerCase());
    return person === undefined ? { kind: 'none' } : { kind: 'found', record: person };
  }
  const first = phrase.trim().split(/\s+/)[0] ?? '';
  return resolveByName(gateway, 'person', first, 'name.firstName');
};

// Quotations and enquiries are named after the buyer or product; also accept "Q-12" style names.
export const resolveDeal = async (gateway: CrmGateway, objectName: 'quotation' | 'enquiry', phrase: string): Promise<Resolution> => {
  const direct = await resolveByName(gateway, objectName, phrase);
  if (direct.kind !== 'none') return direct;

  const company = await resolveByName(gateway, 'company', phrase);
  if (company.kind !== 'found') return company.kind === 'many' ? { kind: 'none' } : company;

  const enquiries = await gateway.listRecordsWhere('enquiry', { buyerId: { eq: company.record.id } }, 50);
  if (objectName === 'enquiry') {
    const newest = [...enquiries].sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')));
    return newest.length === 0 ? { kind: 'none' } : newest.length === 1 ? { kind: 'found', record: newest[0] as CrmRecord } : { kind: 'many', options: newest.slice(0, 5) };
  }

  const quotations = (await Promise.all(enquiries.map((enquiry) => gateway.listRecordsWhere('quotation', { enquiryId: { eq: enquiry.id } }, 20)))).flat();
  const open = quotations.filter((quotation) => !['LOST', 'EXPIRED'].includes(String(quotation.status)));
  return open.length === 0 ? { kind: 'none' } : open.length === 1 ? { kind: 'found', record: open[0] as CrmRecord } : { kind: 'many', options: open.slice(0, 5) };
};
