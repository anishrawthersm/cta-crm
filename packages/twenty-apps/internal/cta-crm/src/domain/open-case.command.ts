import { fail, type CommandResult } from './command-result';
import { DuplicateRecordError, type CrmGateway, type CrmRecord } from './crm-gateway.type';
import { ESCALATION_CONTACT, findExcludedPartyMatch } from './excluded-parties';
import { initialDueDates, SLA_POLICY_VERSION, type CasePriority } from './service-case-policy';
import { CTA_BUSINESS_CALENDAR, type BusinessCalendar } from './sla-clock';

export type OpenCaseInput = {
  caseKey: string;
  subject: string;
  description?: string;
  priority?: CasePriority;
  category?: 'QUOTE_REQUEST' | 'ORDER_ISSUE' | 'QUALITY_COMPLAINT' | 'DOCUMENTATION' | 'PAYMENT' | 'OTHER';
  sourceChannel?: 'EMAIL' | 'WHATSAPP' | 'SMS' | 'PHONE' | 'TELEGRAM' | 'WECHAT' | 'OTHER';
  sourceReference?: string;
  customerEmail?: string;
};

export type OpenCaseData = { outcome: 'opened' | 'already_open'; caseId: string; queue: string };

const QUEUE_BY_CATEGORY: Record<string, string> = {
  QUOTE_REQUEST: 'SALES', ORDER_ISSUE: 'SERVICE', QUALITY_COMPLAINT: 'SERVICE', DOCUMENTATION: 'SERVICE', PAYMENT: 'ACCOUNTS', OTHER: 'SERVICE',
};
const PRIORITIES = new Set(['URGENT', 'HIGH', 'NORMAL', 'LOW']);

const existing = (record: CrmRecord): CommandResult<OpenCaseData> => ({ ok: true, outcome: 'already_open', caseId: record.id, queue: String(record.queue ?? '') });

// One case per source key, so a redelivered message never opens a second case. Unknown senders
// land in the INTAKE queue for identity review instead of being matched by guesswork (spec §2.4).
export const openCase = async (
  gateway: CrmGateway,
  input: OpenCaseInput,
  { now = new Date(), calendar = CTA_BUSINESS_CALENDAR }: { now?: Date; calendar?: BusinessCalendar } = {},
): Promise<CommandResult<OpenCaseData>> => {
  if (!input.caseKey?.trim() || !input.subject?.trim()) {
    return fail('VALIDATION_FAILED', 'caseKey and subject are required');
  }
  if (findExcludedPartyMatch([input.subject, input.description, input.customerEmail]) !== undefined) {
    return fail('ESCALATION_REQUIRED', `Escalate to ${ESCALATION_CONTACT}; no case opened`);
  }

  const found = await gateway.findOneBy('serviceCase', 'caseKey', input.caseKey);
  if (found !== undefined) return existing(found);

  const email = input.customerEmail?.trim().toLowerCase();
  const person = email ? await gateway.findOneBy('person', 'emails.primaryEmail', email) : undefined;
  const category = input.category ?? 'OTHER';
  const priority: CasePriority = input.priority !== undefined && PRIORITIES.has(input.priority) ? input.priority : category === 'QUALITY_COMPLAINT' ? 'HIGH' : 'NORMAL';
  const queue = person === undefined ? 'INTAKE' : (QUEUE_BY_CATEGORY[category] ?? 'SERVICE');

  try {
    const created = await gateway.createRecord('serviceCase', {
      name: input.subject.trim().slice(0, 250),
      caseKey: input.caseKey,
      status: 'NEW',
      priority,
      category,
      queue,
      description: input.description ?? null,
      sourceChannel: input.sourceChannel ?? 'EMAIL',
      sourceReference: input.sourceReference ?? null,
      personId: person?.id ?? null,
      companyId: typeof person?.companyId === 'string' ? person.companyId : null,
      slaPolicyVersion: SLA_POLICY_VERSION,
      slaBreach: 'NONE',
      slaPausedMinutes: 0,
      reopenCount: 0,
      stageVersion: 1,
      ...initialDueDates(priority, now, calendar),
    });

    return { ok: true, outcome: 'opened', caseId: created.id, queue };
  } catch (error) {
    if (!(error instanceof DuplicateRecordError)) throw error;
    const raced = await gateway.findOneBy('serviceCase', 'caseKey', input.caseKey);
    return raced === undefined ? fail('VALIDATION_FAILED', 'Case could not be stored') : existing(raced);
  }
};
