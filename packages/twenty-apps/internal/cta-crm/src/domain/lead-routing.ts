import type { CrmGateway, CrmRecord } from './crm-gateway.type';

// Spec R-2.2-2: explainable assignment with manual override. Rules are checked in order; the first
// one whose owner is active and under capacity wins, otherwise the least-loaded active owner.

export type RoutingOwner = { name: string; maxOpen?: number; active?: boolean };
export type RoutingRule = {
  id: string;
  owner: string;
  classifications?: string[];
  productKeywords?: string[];
  destinations?: string[];
  tiers?: string[];
  sources?: string[];
};
export type RoutingConfig = { owners: RoutingOwner[]; rules: RoutingRule[]; escalationOwner: string };
export type RoutingDecision = { owner: string; reason: string } | { owner: null; reason: string };

export const OPEN_ENQUIRY_STATUSES = ['NEW', 'QUALIFIED', 'QUOTED'];
const DEFAULT_ESCALATION_OWNER = 'Anish';

const stringList = (value: unknown, path: string, errors: string[]): string[] | undefined => {
  if (value === undefined) return undefined;
  if (Array.isArray(value) && value.every((item) => typeof item === 'string' && item.trim() !== '')) return value.map((item: string) => item.trim().toLowerCase());
  errors.push(`${path} must be a list of words`);
  return undefined;
};

export const parseRoutingConfig = (raw: string | undefined): { config?: RoutingConfig; errors: string[] } => {
  if (raw === undefined || raw.trim() === '') return { errors: [] };

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { errors: ['CTA_ROUTING_RULES is not valid JSON'] };
  }

  const input = (parsed ?? {}) as { owners?: unknown; rules?: unknown; escalationOwner?: unknown };
  const errors: string[] = [];
  const owners: RoutingOwner[] = [];

  for (const [index, owner] of (Array.isArray(input.owners) ? input.owners : []).entries()) {
    const entry = owner as Partial<RoutingOwner>;
    if (typeof entry.name !== 'string' || entry.name.trim() === '') {
      errors.push(`owners[${index}].name is required`);
      continue;
    }
    if (entry.maxOpen !== undefined && (!Number.isInteger(entry.maxOpen) || entry.maxOpen < 1)) errors.push(`owners[${index}].maxOpen must be a whole number above 0`);
    owners.push({ name: entry.name.trim(), ...(entry.maxOpen === undefined ? {} : { maxOpen: entry.maxOpen }), active: entry.active !== false });
  }
  if (owners.length === 0) errors.push('owners must list at least one sales owner');

  const ownerNames = new Set(owners.map((owner) => owner.name));
  const rules: RoutingRule[] = [];

  for (const [index, rule] of (Array.isArray(input.rules) ? input.rules : []).entries()) {
    const entry = rule as Record<string, unknown>;
    const path = `rules[${index}]`;
    if (typeof entry.owner !== 'string' || !ownerNames.has(entry.owner)) {
      errors.push(`${path}.owner must be one of the owners`);
      continue;
    }
    const lists = Object.fromEntries(
      (['classifications', 'productKeywords', 'destinations', 'tiers', 'sources'] as const)
        .map((key) => [key, stringList(entry[key], `${path}.${key}`, errors)] as const)
        .filter(([, value]) => value !== undefined),
    );
    if (Object.keys(lists).length === 0) errors.push(`${path} needs at least one condition`);
    rules.push({ id: typeof entry.id === 'string' && entry.id !== '' ? entry.id : `rule-${index + 1}`, owner: entry.owner, ...lists });
  }

  const escalationOwner = typeof input.escalationOwner === 'string' && input.escalationOwner.trim() !== '' ? input.escalationOwner.trim() : DEFAULT_ESCALATION_OWNER;

  return errors.length > 0 ? { errors } : { config: { owners, rules, escalationOwner }, errors };
};

export type RoutingFacts = { classification: string; source: string; destination: string; text: string; tier: string };

const matchingConditions = (rule: RoutingRule, facts: RoutingFacts): string[] | undefined => {
  const reasons: string[] = [];
  const check = (values: string[] | undefined, actual: string, label: string, contains = false) => {
    if (values === undefined) return true;
    const hit = values.find((value) => (contains ? actual.includes(value) : actual === value));
    if (hit !== undefined) reasons.push(`${label} ${hit}`);
    return hit !== undefined;
  };

  const ok =
    check(rule.classifications, facts.classification, 'classification') &&
    check(rule.sources, facts.source, 'source') &&
    check(rule.tiers, facts.tier, 'tier') &&
    check(rule.productKeywords, facts.text, 'product', true) &&
    check(rule.destinations, facts.destination, 'destination', true);

  return ok ? reasons : undefined;
};

export const chooseOwner = (facts: RoutingFacts, config: RoutingConfig, openByOwner: ReadonlyMap<string, number>): RoutingDecision => {
  if (facts.classification === 'escalate') return { owner: config.escalationOwner, reason: 'Escalation: handled by Anish personally, never auto-replied' };

  const available = (name: string) => {
    const owner = config.owners.find((candidate) => candidate.name === name);
    return owner !== undefined && owner.active !== false && (owner.maxOpen === undefined || (openByOwner.get(name) ?? 0) < owner.maxOpen);
  };

  for (const rule of config.rules) {
    const reasons = matchingConditions(rule, facts);
    if (reasons === undefined) continue;
    if (available(rule.owner)) return { owner: rule.owner, reason: `Rule ${rule.id}: ${reasons.join(', ')}` };
  }

  const candidates = config.owners
    .filter((owner) => available(owner.name))
    .sort((left, right) => (openByOwner.get(left.name) ?? 0) - (openByOwner.get(right.name) ?? 0) || left.name.localeCompare(right.name));
  const chosen = candidates[0];

  return chosen === undefined
    ? { owner: null, reason: 'Every sales owner is inactive or at capacity; left for manual assignment' }
    : { owner: chosen.name, reason: `No rule matched; fewest open enquiries (${openByOwner.get(chosen.name) ?? 0})` };
};

const lower = (value: unknown) => (typeof value === 'string' ? value.toLowerCase() : '');

const factsFor = async (gateway: CrmGateway, enquiry: CrmRecord, cache: Map<string, CrmRecord | undefined>): Promise<RoutingFacts> => {
  const lookup = async (objectName: 'product' | 'company', id: unknown) => {
    if (typeof id !== 'string') return undefined;
    const key = `${objectName}:${id}`;
    if (!cache.has(key)) cache.set(key, await gateway.findRecord(objectName, id));
    return cache.get(key);
  };
  const product = await lookup('product', enquiry.productId);
  const buyer = await lookup('company', enquiry.buyerId);

  return {
    classification: lower(enquiry.classification),
    source: lower(enquiry.source),
    destination: lower(enquiry.destination),
    text: [enquiry.name, enquiry.productSpec, product?.name, product?.botanical].map(lower).join(' '),
    tier: lower(buyer?.tier),
  };
};

export type RouteEnquiriesResult = { assigned: { enquiryId: string; owner: string; reason: string }[]; unassigned: { enquiryId: string; reason: string }[] };

// Assigns NEW enquiries that have no owner yet. A name set by hand is never overwritten, and
// duplicates stay unassigned because the original enquiry already has an owner.
export const routeNewEnquiries = async (gateway: CrmGateway, config: RoutingConfig, now: Date = new Date()): Promise<RouteEnquiriesResult> => {
  const open = (await Promise.all(OPEN_ENQUIRY_STATUSES.map((status) => gateway.listRecordsWhere('enquiry', { status: { eq: status } }, 1000)))).flat();
  const openByOwner = new Map<string, number>();
  for (const enquiry of open) {
    if (typeof enquiry.assignedTo === 'string' && enquiry.assignedTo !== '') openByOwner.set(enquiry.assignedTo, (openByOwner.get(enquiry.assignedTo) ?? 0) + 1);
  }

  const waiting = open
    .filter((enquiry) => enquiry.status === 'NEW' && (typeof enquiry.assignedTo !== 'string' || enquiry.assignedTo === ''))
    .sort((left, right) => String(left.receivedAt ?? left.createdAt ?? '').localeCompare(String(right.receivedAt ?? right.createdAt ?? '')));
  const cache = new Map<string, CrmRecord | undefined>();
  const result: RouteEnquiriesResult = { assigned: [], unassigned: [] };

  for (const enquiry of waiting) {
    const decision = chooseOwner(await factsFor(gateway, enquiry, cache), config, openByOwner);

    if (decision.owner === null) {
      result.unassigned.push({ enquiryId: enquiry.id, reason: decision.reason });
      if (enquiry.assignmentReason !== decision.reason) await gateway.updateRecord('enquiry', enquiry.id, { assignmentReason: decision.reason });
      continue;
    }

    await gateway.updateRecord('enquiry', enquiry.id, { assignedTo: decision.owner, assignmentReason: decision.reason, assignedAt: now.toISOString() });
    openByOwner.set(decision.owner, (openByOwner.get(decision.owner) ?? 0) + 1);
    result.assigned.push({ enquiryId: enquiry.id, owner: decision.owner, reason: decision.reason });
  }

  return result;
};
