import { createHash } from 'node:crypto';

import type { CrmGateway, CrmRecord } from './crm-gateway.type';
import { COMPANY_TAGS, PARTY_TYPES, TIERS } from './crm-values';

// Spec §2.3 lists and saved segments. A segment is a rule over existing CRM fields, evaluated
// again when the campaign sends; consent and suppression are rechecked by the CTA engine per send.
export type SegmentRule = {
  countries?: string[];
  tiers?: string[];
  partyTypes?: string[];
  tagsAny?: string[];
  productIds?: string[];
};

const RULE_KEYS = ['countries', 'tiers', 'partyTypes', 'tagsAny', 'productIds'] as const;
const ALLOWED: Partial<Record<(typeof RULE_KEYS)[number], readonly string[]>> = {
  tiers: TIERS.map(([value]) => value),
  partyTypes: PARTY_TYPES.map(([value]) => value),
  tagsAny: COMPANY_TAGS.map(([value]) => value),
};

export const parseSegmentRule = (raw: unknown): { ok: true; rule: SegmentRule } | { ok: false; errors: string[] } => {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, errors: ['segment rule must be an object'] };
  const errors: string[] = [];
  const rule: SegmentRule = {};

  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!(RULE_KEYS as readonly string[]).includes(key)) {
      errors.push(`unknown condition ${key}; use ${RULE_KEYS.join(', ')}`);
      continue;
    }
    if (!Array.isArray(value) || value.length === 0 || !value.every((entry) => typeof entry === 'string' && entry.trim() !== '')) {
      errors.push(`${key} must be a non-empty list of values`);
      continue;
    }
    const allowed = ALLOWED[key as (typeof RULE_KEYS)[number]];
    const unknown = allowed === undefined ? [] : (value as string[]).filter((entry) => !allowed.includes(entry));
    if (unknown.length > 0) errors.push(`${key}: unknown ${unknown.join(', ')}`);
    rule[key as (typeof RULE_KEYS)[number]] = (value as string[]).map((entry) => entry.trim());
  }
  if (errors.length === 0 && Object.keys(rule).length === 0) errors.push('a segment needs at least one condition');

  return errors.length === 0 ? { ok: true, rule } : { ok: false, errors };
};

export type AudienceMember = { person: CrmRecord; company: CrmRecord | undefined; productIds: string[] };

const countryOf = (company: CrmRecord | undefined) => String((company?.address as { addressCountry?: string } | undefined)?.addressCountry ?? '').trim().toLowerCase();

// Every condition given must hold; within a condition any listed value matches.
export const matchesSegment = (rule: SegmentRule, member: AudienceMember): boolean => {
  const company = member.company;
  if (rule.countries !== undefined && !rule.countries.some((country) => country.toLowerCase() === countryOf(company))) return false;
  if (rule.tiers !== undefined && !rule.tiers.includes(String(company?.tier ?? ''))) return false;
  if (rule.partyTypes !== undefined && !rule.partyTypes.includes(String(company?.partyType ?? ''))) return false;
  if (rule.tagsAny !== undefined) {
    const tags = Array.isArray(company?.tags) ? (company.tags as string[]) : [];
    if (!rule.tagsAny.some((tag) => tags.includes(tag))) return false;
  }
  if (rule.productIds !== undefined && !rule.productIds.some((productId) => member.productIds.includes(productId))) return false;
  return true;
};

export type ContactListDefinition = { kind: 'STATIC'; listKey: string; memberIds: string[] } | { kind: 'SEGMENT'; listKey: string; rule: SegmentRule };

// listKey doubles as the engine's list ID, so an unsubscribe applies to this list.
export const readContactList = (list: CrmRecord): { ok: true; definition: ContactListDefinition } | { ok: false; errors: string[] } => {
  const listKey = String(list.listKey ?? '');
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(listKey)) return { ok: false, errors: ['list key must be 1-64 letters, digits, dots, dashes or underscores'] };
  if (list.kind === 'STATIC') {
    const members = list.memberPersonIds;
    if (!Array.isArray(members) || !members.every((id) => typeof id === 'string')) return { ok: false, errors: ['memberPersonIds must be a list of person IDs'] };
    return { ok: true, definition: { kind: 'STATIC', listKey, memberIds: [...new Set(members as string[])].sort() } };
  }
  if (list.kind === 'SEGMENT') {
    const parsed = parseSegmentRule(list.segmentRule);
    return parsed.ok ? { ok: true, definition: { kind: 'SEGMENT', listKey, rule: parsed.rule } } : parsed;
  }
  return { ok: false, errors: ['list kind must be STATIC or SEGMENT'] };
};

// The audience as defined, not as evaluated: a segment's members may change and still match.
export const audienceSpecHash = (definition: ContactListDefinition): string => {
  const canonical = definition.kind === 'STATIC'
    ? { kind: definition.kind, listKey: definition.listKey, memberIds: definition.memberIds }
    : { kind: definition.kind, listKey: definition.listKey, rule: Object.fromEntries(Object.entries(definition.rule).sort(([left], [right]) => left.localeCompare(right)).map(([key, values]) => [key, [...(values as string[])].sort()])) };
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
};

const MAX_SCAN = 5000;

// Twenty returns at most 200 records for one ID filter.
const findInPages = async (gateway: CrmGateway, objectName: 'person' | 'company', ids: string[]) => {
  const records: CrmRecord[] = [];
  for (let start = 0; start < ids.length; start += 200) records.push(...(await gateway.findRecords(objectName, ids.slice(start, start + 200))));
  return records;
};

export const resolveAudience = async (gateway: CrmGateway, definition: ContactListDefinition): Promise<AudienceMember[]> => {
  const people = definition.kind === 'STATIC' ? await findInPages(gateway, 'person', definition.memberIds) : await gateway.listRecords('person', MAX_SCAN);
  const companyIds = [...new Set(people.map((person) => person.companyId).filter((id): id is string => typeof id === 'string' && id !== ''))];
  const companies = new Map((await findInPages(gateway, 'company', companyIds)).map((company) => [company.id, company]));
  const needsProducts = definition.kind === 'SEGMENT' && definition.rule.productIds !== undefined;
  const productsByPerson = new Map<string, string[]>();
  if (needsProducts) {
    for (const enquiry of await gateway.listRecords('enquiry', MAX_SCAN)) {
      if (typeof enquiry.contactId !== 'string' || typeof enquiry.productId !== 'string') continue;
      productsByPerson.set(enquiry.contactId, [...(productsByPerson.get(enquiry.contactId) ?? []), enquiry.productId]);
    }
  }

  const members = people.map((person) => ({ person, company: typeof person.companyId === 'string' ? companies.get(person.companyId) : undefined, productIds: productsByPerson.get(person.id) ?? [] }));
  return definition.kind === 'STATIC' ? members : members.filter((member) => matchesSegment(definition.rule, member));
};

export const CAMPAIGN_MERGE_FIELDS = ['firstName', 'lastName', 'companyName', 'country'] as const;
export type CampaignMergeField = (typeof CAMPAIGN_MERGE_FIELDS)[number];

export const mergeValuesFor = ({ person, company }: Pick<AudienceMember, 'person' | 'company'>): Record<CampaignMergeField, string> => {
  const name = (person.name ?? {}) as { firstName?: string; lastName?: string };
  return {
    firstName: String(name.firstName ?? '').trim(),
    lastName: String(name.lastName ?? '').trim(),
    companyName: String(company?.name ?? '').trim(),
    country: String((company?.address as { addressCountry?: string } | undefined)?.addressCountry ?? '').trim(),
  };
};

export const personEmail = (person: CrmRecord) => {
  const email = (person.emails as { primaryEmail?: string } | undefined)?.primaryEmail;
  return typeof email === 'string' && email.trim() !== '' ? email.trim() : undefined;
};

export type RecipientVerification = { status: 'valid' | 'risky' | 'invalid' | 'unknown' | 'unverified'; guessed: boolean; verifiedAt?: string };

const VERIFICATION_STATUS: Record<string, RecipientVerification['status']> = { VALID: 'valid', RISKY: 'risky', INVALID: 'invalid', UNKNOWN: 'unknown' };

// The CRM's ListClean result as evidence for the CTA engine, which refuses anything but valid.
export const recipientVerificationOf = (person: CrmRecord): RecipientVerification => ({
  status: VERIFICATION_STATUS[String(person.emailVerification ?? '')] ?? 'unverified',
  guessed: person.emailOrigin === 'GUESSED',
  ...(typeof person.emailVerifiedAt === 'string' && person.emailVerifiedAt !== '' ? { verifiedAt: person.emailVerifiedAt } : {}),
});
