import { fail, type CommandResult } from './command-result';
import type { CrmGateway, CrmRecord } from './crm-gateway.type';
import { closedOn, dealValueInr, isOpen, isWon } from './pipeline-forecast';

// Spec R-2.2-4: group buyers (a parent company with plants or subsidiaries). Guide:
// docs/cta/guides/account-hierarchy.md.

// Top company plus three levels below it: group, region or subsidiary, plant, unit.
export const MAX_GROUP_LEVELS = 4;
export const OPEN_ENQUIRY_STATUSES = ['NEW', 'QUALIFIED', 'QUOTED'];
const COMPANY_LIMIT = 2000;

type CompanyLink = { id: string; name?: unknown; parentCompanyId?: unknown };

const parentOf = (byId: Map<string, CompanyLink>, id: string): string | undefined => {
  const parentId = byId.get(id)?.parentCompanyId;
  return typeof parentId === 'string' && parentId !== '' ? parentId : undefined;
};

const indexCompanies = (companies: readonly CompanyLink[]) => new Map(companies.map((company) => [company.id, company]));

const childrenIndex = (companies: readonly CompanyLink[]) => {
  const children = new Map<string, string[]>();
  for (const company of companies) {
    const parentId = typeof company.parentCompanyId === 'string' && company.parentCompanyId !== '' ? company.parentCompanyId : undefined;
    if (parentId !== undefined) children.set(parentId, [...(children.get(parentId) ?? []), company.id]);
  }
  return children;
};

// Ancestors from the parent upwards; looped says the chain came back on itself.
const ancestorsOf = (byId: Map<string, CompanyLink>, id: string): { chain: string[]; looped: boolean } => {
  const chain: string[] = [];
  const seen = new Set([id]);
  let current = parentOf(byId, id);
  while (current !== undefined) {
    if (seen.has(current)) return { chain, looped: true };
    seen.add(current);
    chain.push(current);
    current = parentOf(byId, current);
  }
  return { chain, looped: false };
};

// The company and everything below it, each once even if the data holds a loop.
export const subtreeOf = (companies: readonly CompanyLink[], rootId: string): string[] => {
  const children = childrenIndex(companies);
  const members: string[] = [];
  const seen = new Set<string>();
  const queue = [rootId];
  while (queue.length > 0) {
    const id = queue.shift() as string;
    if (seen.has(id)) continue;
    seen.add(id);
    members.push(id);
    queue.push(...(children.get(id) ?? []));
  }
  return members;
};

// Levels below the company: a company with no children has height 0.
const heightOf = (children: Map<string, string[]>, id: string, seen = new Set<string>()): number => {
  if (seen.has(id)) return 0;
  seen.add(id);
  return Math.max(0, ...(children.get(id) ?? []).map((child) => 1 + heightOf(children, child, seen)));
};

export type ParentRefusal = { code: 'SAME_COMPANY' | 'LOOP' | 'TOO_DEEP' | 'NOT_FOUND'; message: string };

export const checkParentChange = (companies: readonly CompanyLink[], companyId: string, parentCompanyId: string | null): ParentRefusal | undefined => {
  const byId = indexCompanies(companies);
  if (!byId.has(companyId)) return { code: 'NOT_FOUND', message: `company ${companyId} not found` };
  if (parentCompanyId === null) return undefined;
  if (!byId.has(parentCompanyId)) return { code: 'NOT_FOUND', message: `parent company ${parentCompanyId} not found` };
  if (parentCompanyId === companyId) return { code: 'SAME_COMPANY', message: 'A company cannot be its own parent' };

  const { chain, looped } = ancestorsOf(byId, parentCompanyId);
  if (looped || chain.includes(companyId)) {
    return { code: 'LOOP', message: `${String(byId.get(parentCompanyId)?.name ?? parentCompanyId)} is already under ${String(byId.get(companyId)?.name ?? companyId)}, so this would make a loop` };
  }

  // Levels after the change: the parent's chain, the parent, the company and what hangs under it.
  const levels = chain.length + 2 + heightOf(childrenIndex(companies), companyId);
  if (levels > MAX_GROUP_LEVELS) {
    return { code: 'TOO_DEEP', message: `This would make a group ${levels} levels deep; the limit is ${MAX_GROUP_LEVELS}` };
  }
  return undefined;
};

// Problems a direct edit in the record page can leave, since only /companies/parent checks.
export const findHierarchyProblems = (companies: readonly CompanyLink[]): string[] => {
  const byId = indexCompanies(companies);
  const children = childrenIndex(companies);
  const problems: string[] = [];
  const reportedLoops = new Set<string>();
  const name = (id: string) => String(byId.get(id)?.name ?? id);

  for (const company of companies) {
    const { chain, looped } = ancestorsOf(byId, company.id);
    if (looped) {
      const key = [company.id, ...chain].sort().join(',');
      if (!reportedLoops.has(key)) {
        reportedLoops.add(key);
        problems.push(`Loop in the parent chain of ${name(company.id)}`);
      }
      continue;
    }
    if (chain.length === 0 && (children.get(company.id) ?? []).length > 0) {
      const levels = 1 + heightOf(children, company.id);
      if (levels > MAX_GROUP_LEVELS) problems.push(`Group ${name(company.id)} is ${levels} levels deep; the limit is ${MAX_GROUP_LEVELS}`);
    }
  }
  return problems;
};

// Group label for each company: the top company's name when it is in a group of two or more.
export const accountGroupLabels = (companies: readonly CompanyLink[]): Map<string, string | null> => {
  const byId = indexCompanies(companies);
  const children = childrenIndex(companies);
  const labels = new Map<string, string | null>();
  for (const company of companies) {
    const { chain, looped } = ancestorsOf(byId, company.id);
    const topId = looped ? undefined : (chain.at(-1) ?? company.id);
    const inGroup = chain.length > 0 || (children.get(company.id) ?? []).length > 0;
    labels.set(company.id, topId === undefined || !inGroup ? null : String(byId.get(topId)?.name ?? topId));
  }
  return labels;
};

export type SetParentInput = { companyId: string; parentCompanyId: string | null; actor: string };

export const setParentCompany = async (
  gateway: CrmGateway,
  input: SetParentInput,
): Promise<CommandResult<{ companyId: string; parentCompanyId: string | null; groupUpdates: number }>> => {
  const companies = await gateway.listRecords('company', COMPANY_LIMIT);
  const refusal = checkParentChange(companies, input.companyId, input.parentCompanyId);
  if (refusal !== undefined) return fail(refusal.code === 'NOT_FOUND' ? 'NOT_FOUND' : 'VALIDATION_FAILED', refusal.message, { reason: refusal.code });

  await gateway.updateRecord('company', input.companyId, { parentCompanyId: input.parentCompanyId });
  const after = companies.map((company) => (company.id === input.companyId ? { ...company, parentCompanyId: input.parentCompanyId } : company));
  let groupUpdates = 0;
  for (const [id, label] of accountGroupLabels(after)) {
    const current = companies.find((company) => company.id === id)?.accountGroup ?? null;
    if ((current === '' ? null : current) !== label) {
      await gateway.updateRecord('company', id, { accountGroup: label });
      groupUpdates += 1;
    }
  }
  return { ok: true, companyId: input.companyId, parentCompanyId: input.parentCompanyId, groupUpdates };
};

export type MemberRollup = { companyId: string; name: string; openPipelineInr: number; openDeals: number; wonLast12MonthsInr: number; wonDeals: number; openEnquiries: number; healthBand: string | null };

export type GroupRollup = {
  companyId: string;
  name: string;
  members: number;
  openPipelineInr: number;
  openDeals: number;
  wonLast12MonthsInr: number;
  wonDeals: number;
  openEnquiries: number;
  unvaluedDeals: number;
  atRiskMembers: number;
  byMember: MemberRollup[];
  window: { from: string; to: string };
};

export type GroupRollupInput = {
  now: Date;
  companyId: string;
  companies: readonly CrmRecord[];
  opportunities: readonly CrmRecord[];
  enquiries: readonly CrmRecord[];
  fxRatesToInr: Readonly<Record<string, number>>;
};

const twelveMonthsBefore = (now: Date) => {
  const from = new Date(now.getTime());
  from.setUTCMonth(from.getUTCMonth() - 12);
  return from;
};

// Open pipeline counts open deals at set FX rates; won value counts deals closed in the twelve
// months up to now; open enquiries are NEW, QUALIFIED or QUOTED. All sum the company and below.
export const buildGroupRollup = ({ now, companyId, companies, opportunities, enquiries, fxRatesToInr }: GroupRollupInput): GroupRollup | undefined => {
  const root = companies.find((company) => company.id === companyId);
  if (root === undefined) return undefined;
  const memberIds = subtreeOf(companies, companyId);
  const from = twelveMonthsBefore(now);
  let unvaluedDeals = 0;

  const byMember = memberIds.map((memberId): MemberRollup => {
    const company = companies.find((candidate) => candidate.id === memberId) as CrmRecord;
    const deals = opportunities.filter((deal) => deal.companyId === memberId);
    const open = deals.filter(isOpen);
    const won = deals.filter((deal) => {
      if (!isWon(deal)) return false;
      const raw = closedOn(deal);
      const time = typeof raw === 'string' ? new Date(raw).getTime() : Number.NaN;
      return time >= from.getTime() && time <= now.getTime();
    });
    const valueOf = (deal: CrmRecord) => {
      const value = dealValueInr(deal, fxRatesToInr);
      if (value === undefined) unvaluedDeals += 1;
      return value ?? 0;
    };
    return {
      companyId: memberId,
      name: String(company.name ?? memberId),
      openPipelineInr: open.reduce((sum, deal) => sum + valueOf(deal), 0),
      openDeals: open.length,
      wonLast12MonthsInr: won.reduce((sum, deal) => sum + valueOf(deal), 0),
      wonDeals: won.length,
      openEnquiries: enquiries.filter((enquiry) => enquiry.buyerId === memberId && OPEN_ENQUIRY_STATUSES.includes(String(enquiry.status))).length,
      healthBand: typeof company.healthBand === 'string' ? company.healthBand : null,
    };
  });
  const total = (key: 'openPipelineInr' | 'openDeals' | 'wonLast12MonthsInr' | 'wonDeals' | 'openEnquiries') => byMember.reduce((sum, member) => sum + member[key], 0);

  return {
    companyId,
    name: String(root.name ?? companyId),
    members: byMember.length,
    openPipelineInr: total('openPipelineInr'),
    openDeals: total('openDeals'),
    wonLast12MonthsInr: total('wonLast12MonthsInr'),
    wonDeals: total('wonDeals'),
    openEnquiries: total('openEnquiries'),
    unvaluedDeals,
    atRiskMembers: byMember.filter((member) => member.healthBand === 'AT_RISK').length,
    byMember,
    window: { from: from.toISOString(), to: now.toISOString() },
  };
};
