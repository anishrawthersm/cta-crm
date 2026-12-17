import { recipientVerificationOf, type RecipientVerification } from './campaign-audience';
import { fail, type CommandResult } from './command-result';
import { DuplicateRecordError, type CrmGateway, type CrmRecord } from './crm-gateway.type';
import { ESCALATION_CONTACT, findExcludedPartyMatch } from './excluded-parties';
import { renderMergeFields, sequenceSpecHash, validateSequenceSteps, type SequenceStep } from './sequence-definition';
import { addBusinessMinutes, CTA_BUSINESS_CALENDAR, type BusinessCalendar } from './sla-clock';

const BUSINESS_DAY_MINUTES = CTA_BUSINESS_CALENDAR.endMinute - CTA_BUSINESS_CALENDAR.startMinute;

export const publishSequence = async (gateway: CrmGateway, input: { sequenceId: string; actor: string }, now = new Date()): Promise<CommandResult<{ versionKey: string; specHash: string }>> => {
  const sequence = await gateway.findRecord('sequence', input.sequenceId);
  if (sequence === undefined) return fail('NOT_FOUND', `Sequence ${input.sequenceId} not found`);
  if (sequence.status !== 'DRAFT') return fail('TRANSITION_NOT_ALLOWED', 'Only a draft can be published; revise a published sequence into a new draft');

  const validation = validateSequenceSteps(sequence.steps);
  if (!validation.ok) return fail('VALIDATION_FAILED', 'Sequence steps are invalid', { errors: validation.errors });

  const specHash = sequenceSpecHash(validation.steps);
  await gateway.updateRecord('sequence', sequence.id, { status: 'PUBLISHED', specHash, publishedAt: now.toISOString(), publishedBy: input.actor });
  return { ok: true, versionKey: String(sequence.versionKey), specHash };
};

// Copies a published version into the next draft; running enrollments keep their pinned version.
export const reviseSequence = async (gateway: CrmGateway, input: { sequenceId: string }): Promise<CommandResult<{ sequenceId: string; versionKey: string }>> => {
  const sequence = await gateway.findRecord('sequence', input.sequenceId);
  if (sequence === undefined) return fail('NOT_FOUND', `Sequence ${input.sequenceId} not found`);
  if (sequence.status !== 'PUBLISHED') return fail('TRANSITION_NOT_ALLOWED', 'Only a published sequence can be revised');

  const version = Number(sequence.version ?? 1) + 1;
  const versionKey = `${String(sequence.sequenceKey)}@${version}`;
  try {
    const draft = await gateway.createRecord('sequence', { name: sequence.name, sequenceKey: sequence.sequenceKey, version, versionKey, status: 'DRAFT', steps: sequence.steps });
    return { ok: true, sequenceId: draft.id, versionKey };
  } catch (error) {
    if (error instanceof DuplicateRecordError) return fail('VALIDATION_FAILED', `${versionKey} already exists`);
    throw error;
  }
};

export const enrollInSequence = async (gateway: CrmGateway, input: { versionKey: string; personId: string; actor: string }, now = new Date()): Promise<CommandResult<{ outcome: 'enrolled' | 'already_enrolled'; enrollmentId: string }>> => {
  const sequence = await gateway.findOneBy('sequence', 'versionKey', input.versionKey);
  if (sequence === undefined || sequence.status !== 'PUBLISHED') return fail('TRANSITION_NOT_ALLOWED', 'Enroll only into a published sequence version');

  const person = await gateway.findRecord('person', input.personId);
  if (person === undefined) return fail('NOT_FOUND', `Person ${input.personId} not found`);
  const company = typeof person.companyId === 'string' ? await gateway.findRecord('company', person.companyId) : undefined;
  if (findExcludedPartyMatch([String(company?.name ?? '')]) !== undefined) return fail('ESCALATION_REQUIRED', `Escalate to ${ESCALATION_CONTACT}; not enrolled`);

  const enrollmentKey = `${input.versionKey}:${input.personId}`;
  const existing = await gateway.findOneBy('sequenceEnrollment', 'enrollmentKey', enrollmentKey);
  if (existing !== undefined) return { ok: true, outcome: 'already_enrolled', enrollmentId: existing.id };

  const steps = sequence.steps as SequenceStep[];
  const created = await gateway.createRecord('sequenceEnrollment', {
    name: `${String(sequence.name)} — ${input.personId}`,
    enrollmentKey,
    sequenceVersionKey: input.versionKey,
    specHash: sequence.specHash,
    personId: input.personId,
    companyId: company?.id ?? null,
    status: 'ACTIVE',
    currentStepId: steps[0]?.id ?? null,
    nextStepAt: now.toISOString(),
    enrolledAt: now.toISOString(),
    enrolledBy: input.actor,
    history: [],
  });
  return { ok: true, outcome: 'enrolled', enrollmentId: created.id };
};

export type EmailQueueResult = { status: 'queued'; operationId: string } | { status: 'unavailable'; reason: string };
export type SequencePorts = {
  // recipientVerification is the CRM's ListClean evidence; the engine refuses unverified external addresses.
  queueEmail: (message: { logicalSendId: string; to: string; subject: string; text: string; purpose: 'marketing' | 'service' | 'transactional'; recipientVerification?: RecipientVerification }) => Promise<EmailQueueResult>;
};

const personName = (person: CrmRecord) => String((person.name as { firstName?: string } | undefined)?.firstName ?? '');
const personEmail = (person: CrmRecord) => (person.emails as { primaryEmail?: string } | undefined)?.primaryEmail;

const hasRepliedSince = async (gateway: CrmGateway, personId: string, since: string) =>
  (await gateway.listRecordsWhere('enquiry', { contactId: { eq: personId } }, 200)).some((enquiry) => String(enquiry.createdAt ?? '') > since);

const hasOpenQuotation = async (gateway: CrmGateway, personId: string) => {
  for (const enquiry of await gateway.listRecordsWhere('enquiry', { contactId: { eq: personId } }, 200)) {
    const quotations = await gateway.listRecordsWhere('quotation', { enquiryId: { eq: enquiry.id } }, 50);
    if (quotations.some((quotation) => ['SENT', 'PENDING_APPROVAL', 'APPROVED'].includes(String(quotation.status)))) return true;
  }
  return false;
};

// A contact without a company has an empty companyId on a live Twenty server, which is not a valid UUID to filter on.
const isConverted = async (gateway: CrmGateway, enrollment: CrmRecord) =>
  typeof enrollment.companyId === 'string' &&
  enrollment.companyId !== '' &&
  (await gateway.listRecordsWhere('opportunity', { companyId: { eq: enrollment.companyId } }, 200)).some((opportunity) => opportunity.stage === 'CUSTOMER');

export type AdvanceResult = { advanced: number; stopped: number; completed: number; tasksCreated: number; emailsQueued: number };

// Hourly. Stop rules run before every step (reply, conversion, changed definition), so outreach
// ends as soon as one applies. Sends are queued with the twenty-cta gateway, which re-checks consent,
// suppression and the sender switches at dispatch.
export const advanceSequences = async (gateway: CrmGateway, ports: SequencePorts, now = new Date(), calendar: BusinessCalendar = CTA_BUSINESS_CALENDAR): Promise<AdvanceResult> => {
  const result: AdvanceResult = { advanced: 0, stopped: 0, completed: 0, tasksCreated: 0, emailsQueued: 0 };

  for (const enrollment of await gateway.listRecordsWhere('sequenceEnrollment', { status: { eq: 'ACTIVE' } }, 500)) {
    if (typeof enrollment.nextStepAt === 'string' && new Date(enrollment.nextStepAt) > now) continue;

    const history = Array.isArray(enrollment.history) ? [...(enrollment.history as unknown[])] : [];
    const finish = async (status: 'STOPPED' | 'COMPLETED', reason: string) => {
      history.push({ at: now.toISOString(), event: status, reason });
      await gateway.updateRecord('sequenceEnrollment', enrollment.id, { status, stopReason: reason, currentStepId: null, nextStepAt: null, history });
      result[status === 'STOPPED' ? 'stopped' : 'completed'] += 1;
    };

    const sequence = await gateway.findOneBy('sequence', 'versionKey', String(enrollment.sequenceVersionKey));
    if (sequence === undefined || sequenceSpecHash(sequence.steps) !== enrollment.specHash) {
      await finish('STOPPED', 'definition_changed');
      continue;
    }
    if (await hasRepliedSince(gateway, String(enrollment.personId), String(enrollment.enrolledAt))) {
      await finish('STOPPED', 'replied');
      continue;
    }
    if (await isConverted(gateway, enrollment)) {
      await finish('STOPPED', 'converted');
      continue;
    }

    const steps = sequence.steps as SequenceStep[];
    const index = steps.findIndex((step) => step.id === enrollment.currentStepId);
    const step = steps[index];
    if (step === undefined) {
      await finish('COMPLETED', 'all_steps_done');
      continue;
    }

    let nextId = steps[index + 1]?.id ?? null;
    let nextAt = now;
    const person = await gateway.findRecord('person', String(enrollment.personId));

    if (step.type === 'email') {
      const company = typeof enrollment.companyId === 'string' ? await gateway.findRecord('company', enrollment.companyId) : undefined;
      const values = { firstName: person === undefined ? '' : personName(person), companyName: String(company?.name ?? '') };
      const to = person === undefined ? undefined : personEmail(person);
      const queued = to === undefined
        ? ({ status: 'unavailable', reason: 'no_email_address' } as const)
        : await ports.queueEmail({ logicalSendId: `seq:${enrollment.id}:${step.id}`, to, subject: renderMergeFields(step.subject, values), text: renderMergeFields(step.body, values), purpose: step.purpose, recipientVerification: recipientVerificationOf(person as CrmRecord) });

      if (queued.status === 'queued') {
        result.emailsQueued += 1;
        history.push({ at: now.toISOString(), stepId: step.id, event: 'email_queued', operationId: queued.operationId });
      } else {
        // Without a send path the step becomes a manual task, so the seller still sees it.
        await gateway.createRecord('task', { title: `Send by hand: ${step.subject} (${values.firstName || enrollment.personId})`, status: 'TODO', dueAt: now.toISOString() });
        result.tasksCreated += 1;
        history.push({ at: now.toISOString(), stepId: step.id, event: 'email_manual_task', reason: queued.reason });
      }
    } else if (step.type === 'task') {
      await gateway.createRecord('task', { title: `${step.title} (${person === undefined ? enrollment.personId : personName(person)})`, status: 'TODO', dueAt: now.toISOString() });
      result.tasksCreated += 1;
      history.push({ at: now.toISOString(), stepId: step.id, event: 'task_created' });
    } else if (step.type === 'wait') {
      nextAt = addBusinessMinutes(now, step.businessDays * BUSINESS_DAY_MINUTES, calendar);
      history.push({ at: now.toISOString(), stepId: step.id, event: 'waiting', until: nextAt.toISOString() });
    } else {
      const passed = step.condition === 'replied'
        ? await hasRepliedSince(gateway, String(enrollment.personId), String(enrollment.enrolledAt))
        : await hasOpenQuotation(gateway, String(enrollment.personId));
      nextId = passed ? step.thenStepId : step.elseStepId;
      // Record why the branch went the way it did (spec §2.5).
      history.push({ at: now.toISOString(), stepId: step.id, event: 'branch', condition: step.condition, passed });
    }

    result.advanced += 1;
    if (nextId === null) {
      await gateway.updateRecord('sequenceEnrollment', enrollment.id, { history });
      await finish('COMPLETED', 'all_steps_done');
    } else {
      await gateway.updateRecord('sequenceEnrollment', enrollment.id, { currentStepId: nextId, nextStepAt: nextAt.toISOString(), history });
    }
  }

  return result;
};

export const stopEnrollment = async (gateway: CrmGateway, input: { enrollmentId: string; reason: string; actor: string }, now = new Date()): Promise<CommandResult<{ enrollmentId: string }>> => {
  const enrollment = await gateway.findRecord('sequenceEnrollment', input.enrollmentId);
  if (enrollment === undefined) return fail('NOT_FOUND', `Enrollment ${input.enrollmentId} not found`);
  if (enrollment.status !== 'ACTIVE') return fail('TRANSITION_NOT_ALLOWED', 'Enrollment is not active');
  if (!input.reason?.trim()) return fail('MISSING_REQUIRED_FIELDS', 'Give a reason', { missingFields: ['reason'] });

  const history = [...((enrollment.history as unknown[] | undefined) ?? []), { at: now.toISOString(), event: 'STOPPED', reason: input.reason, actor: input.actor }];
  await gateway.updateRecord('sequenceEnrollment', enrollment.id, { status: 'STOPPED', stopReason: `manual: ${input.reason}`, currentStepId: null, nextStepAt: null, history });
  return { ok: true, enrollmentId: enrollment.id };
};
