import { createHash } from 'node:crypto';

import {
  audienceSpecHash,
  CAMPAIGN_MERGE_FIELDS,
  mergeValuesFor,
  personEmail,
  readContactList,
  recipientVerificationOf,
  resolveAudience,
  type AudienceMember,
  type CampaignMergeField,
  type ContactListDefinition,
  type RecipientVerification,
} from './campaign-audience';
import { fail, type CommandResult } from './command-result';
import { DuplicateRecordError, type CrmGateway, type CrmRecord } from './crm-gateway.type';
import { CTA_INTERNAL_DOMAINS } from './enquiry-classifier';
import { ESCALATION_CONTACT, findExcludedPartyMatch } from './excluded-parties';
import type { EmailQueueResult } from './sequence.commands';

// Spec §2.3 campaigns (R-2.3-1/2/3): versioned templates, a list or saved segment, a sender and a
// schedule, approved as one exact combination. Every send still goes through the CTA engine,
// which rechecks consent, suppression, verification and the daily cap when it dispatches.

export type CampaignEmail = {
  logicalSendId: string;
  to: string;
  subject: string;
  text: string;
  purpose: 'marketing';
  connectionId: string;
  listId: string;
  campaignId?: string;
  recipientVerification?: RecipientVerification;
};

export type CampaignReport = Record<string, unknown> & { opensMeasured: false };

export type CampaignPorts = {
  queueEmail: (message: CampaignEmail) => Promise<EmailQueueResult>;
  report: (campaignId: string) => Promise<{ ok: true; report: CampaignReport } | { ok: false; reason: string }>;
};

export type CampaignSettings = {
  senderConnectionId: string | undefined;
  testRecipients: string[];
  internalDomains: string[];
  maxAudience: number;
};

export const DEFAULT_MAX_AUDIENCE = 200;

export const readCampaignSettings = (environment: Record<string, string | undefined>): CampaignSettings => {
  const list = (value: string | undefined) => (value ?? '').split(',').map((entry) => entry.trim().toLowerCase()).filter(Boolean);
  const maxAudience = Number(environment.CTA_CAMPAIGN_MAX_AUDIENCE);
  const internalDomains = list(environment.CTA_EMAIL_INTERNAL_DOMAINS);
  return {
    senderConnectionId: environment.CTA_CAMPAIGN_SENDER_CONNECTION_ID?.trim() || undefined,
    testRecipients: list(environment.CTA_CAMPAIGN_TEST_RECIPIENTS),
    internalDomains: internalDomains.length > 0 ? internalDomains : CTA_INTERNAL_DOMAINS,
    maxAudience: Number.isInteger(maxAudience) && maxAudience > 0 ? maxAudience : DEFAULT_MAX_AUDIENCE,
  };
};

const MERGE_FIELD_PATTERN = /\{\{\s*([A-Za-z]+)\s*\}\}/g;
const mergeFieldsIn = (text: string) => [...text.matchAll(MERGE_FIELD_PATTERN)].map((match) => match[1] as string);

// INSTRUCTIONS §5: plain human-style bodies, so no markup (and so no tracking pixel either).
export const validateTemplateContent = (subject: unknown, body: unknown): string[] => {
  const errors: string[] = [];
  if (typeof subject !== 'string' || subject.trim() === '') errors.push('subject is empty');
  else if (/[\r\n]/.test(subject) || subject.length > 200) errors.push('subject must be one line of at most 200 characters');
  if (typeof body !== 'string' || body.trim() === '') errors.push('body is empty');
  else if (body.length > 20_000) errors.push('body is longer than 20,000 characters');
  const text = `${typeof subject === 'string' ? subject : ''}\n${typeof body === 'string' ? body : ''}`;
  if (/<\/?[a-z][^>]*>/i.test(text)) errors.push('write plain text: HTML tags and images are not allowed');
  for (const field of new Set(mergeFieldsIn(text))) {
    if (!(CAMPAIGN_MERGE_FIELDS as readonly string[]).includes(field)) errors.push(`unknown merge field {{${field}}}; use ${CAMPAIGN_MERGE_FIELDS.map((name) => `{{${name}}}`).join(', ')}`);
  }
  return errors;
};

export const templateContentHash = (subject: unknown, body: unknown) => createHash('sha256').update(JSON.stringify({ subject: subject ?? null, body: body ?? null })).digest('hex');

// A published version is frozen by its hash; an edit made after publishing shows up as a mismatch.
export const isTemplateIntact = (template: CrmRecord) => template.status === 'PUBLISHED' && template.contentHash === templateContentHash(template.subject, template.body);

export const renderCampaignText = (text: string, values: Record<CampaignMergeField, string>) =>
  text.replace(MERGE_FIELD_PATTERN, (_match, field: string) => values[field as CampaignMergeField] ?? '');

export const emptyMergeFields = (template: Record<string, unknown>, values: Record<CampaignMergeField, string>): CampaignMergeField[] =>
  [...new Set(mergeFieldsIn(`${String(template.subject ?? '')}\n${String(template.body ?? '')}`))]
    .filter((field): field is CampaignMergeField => (CAMPAIGN_MERGE_FIELDS as readonly string[]).includes(field) && values[field as CampaignMergeField] === '');

export const publishTemplate = async (gateway: CrmGateway, input: { templateId: string; actor: string }, now = new Date()): Promise<CommandResult<{ versionKey: string; contentHash: string }>> => {
  const template = await gateway.findRecord('emailTemplate', input.templateId);
  if (template === undefined) return fail('NOT_FOUND', `Template ${input.templateId} not found`);
  if (template.status !== 'DRAFT') return fail('TRANSITION_NOT_ALLOWED', 'Only a draft can be published; revise a published template into a new draft');
  const errors = validateTemplateContent(template.subject, template.body);
  if (errors.length > 0) return fail('VALIDATION_FAILED', 'Template is not ready', { errors });

  const contentHash = templateContentHash(template.subject, template.body);
  await gateway.updateRecord('emailTemplate', template.id, { status: 'PUBLISHED', contentHash, publishedAt: now.toISOString(), publishedBy: input.actor });
  return { ok: true, versionKey: String(template.versionKey), contentHash };
};

export const reviseTemplate = async (gateway: CrmGateway, input: { templateId: string }): Promise<CommandResult<{ templateId: string; versionKey: string }>> => {
  const template = await gateway.findRecord('emailTemplate', input.templateId);
  if (template === undefined) return fail('NOT_FOUND', `Template ${input.templateId} not found`);
  if (template.status !== 'PUBLISHED') return fail('TRANSITION_NOT_ALLOWED', 'Only a published template can be revised');

  const version = Number(template.version ?? 1) + 1;
  const versionKey = `${String(template.templateKey)}@${version}`;
  try {
    const draft = await gateway.createRecord('emailTemplate', { name: template.name, templateKey: template.templateKey, version, versionKey, status: 'DRAFT', subject: template.subject, body: template.body });
    return { ok: true, templateId: draft.id, versionKey };
  } catch (error) {
    if (error instanceof DuplicateRecordError) return fail('VALIDATION_FAILED', `${versionKey} already exists`);
    throw error;
  }
};

const memberFor = async (gateway: CrmGateway, personId: string): Promise<AudienceMember | undefined> => {
  const person = await gateway.findRecord('person', personId);
  if (person === undefined) return undefined;
  const company = typeof person.companyId === 'string' && person.companyId !== '' ? await gateway.findRecord('company', person.companyId) : undefined;
  return { person, company, productIds: [] };
};

// Renders a draft or a published version with a real contact's fields and flags any that are empty.
export const previewTemplate = async (gateway: CrmGateway, input: { templateId: string; personId: string }): Promise<CommandResult<{ to: string | null; subject: string; body: string; emptyMergeFields: CampaignMergeField[]; problems: string[] }>> => {
  const template = await gateway.findRecord('emailTemplate', input.templateId);
  if (template === undefined) return fail('NOT_FOUND', `Template ${input.templateId} not found`);
  const member = await memberFor(gateway, input.personId);
  if (member === undefined) return fail('NOT_FOUND', `Person ${input.personId} not found`);

  const values = mergeValuesFor(member);
  return {
    ok: true,
    to: personEmail(member.person) ?? null,
    subject: renderCampaignText(String(template.subject ?? ''), values),
    body: renderCampaignText(String(template.body ?? ''), values),
    emptyMergeFields: emptyMergeFields(template, values),
    problems: validateTemplateContent(template.subject, template.body),
  };
};

// Test sends reach only the configured internal CTA test addresses, never a buyer.
export const testSendTemplate = async (
  gateway: CrmGateway,
  ports: Pick<CampaignPorts, 'queueEmail'>,
  input: { templateId: string; to: string; personId?: string },
  settings: CampaignSettings,
  now = new Date(),
): Promise<CommandResult<{ queued: boolean; reason?: string; emptyMergeFields: CampaignMergeField[] }>> => {
  const to = input.to.trim().toLowerCase();
  const internal = (address: string) => settings.internalDomains.includes(address.split('@')[1] ?? '');
  if (!settings.testRecipients.includes(to) || !internal(to)) {
    return fail('VALIDATION_FAILED', `${input.to} is not an internal test recipient; add a CTA address to CTA_CAMPAIGN_TEST_RECIPIENTS`);
  }
  if (settings.senderConnectionId === undefined) return fail('VALIDATION_FAILED', 'Set CTA_CAMPAIGN_SENDER_CONNECTION_ID first');
  const template = await gateway.findRecord('emailTemplate', input.templateId);
  if (template === undefined) return fail('NOT_FOUND', `Template ${input.templateId} not found`);
  const errors = validateTemplateContent(template.subject, template.body);
  if (errors.length > 0) return fail('VALIDATION_FAILED', 'Template is not ready', { errors });

  const member = input.personId === undefined ? undefined : await memberFor(gateway, input.personId);
  const values = member === undefined ? { firstName: 'Test', lastName: 'Contact', companyName: 'Test Company', country: 'India' } : mergeValuesFor(member);
  const queued = await ports.queueEmail({
    logicalSendId: `template-test:${String(template.versionKey)}:${to}:${now.toISOString().slice(0, 16)}`,
    to,
    subject: `[Test] ${renderCampaignText(String(template.subject), values)}`,
    text: renderCampaignText(String(template.body), values),
    purpose: 'marketing',
    connectionId: settings.senderConnectionId,
    listId: 'test-sends',
  });
  return { ok: true, queued: queued.status === 'queued', ...(queued.status === 'queued' ? {} : { reason: queued.reason }), emptyMergeFields: emptyMergeFields(template, values) };
};

export type RecipientPlan = { member: AudienceMember; to: string; subject: string; text: string; verification: RecipientVerification };
export type AudiencePlan = {
  audienceSize: number;
  recipients: RecipientPlan[];
  skipped: Record<string, number>;
  flagged: { personId: string; emptyMergeFields: CampaignMergeField[] }[];
};

// Reasons a contact is left out here mirror the engine's own refusals, so the owner sees them
// before approving; the engine applies them again (and consent and suppression) at dispatch.
export const planAudience = (template: CrmRecord, members: AudienceMember[]): AudiencePlan => {
  const plan: AudiencePlan = { audienceSize: members.length, recipients: [], skipped: {}, flagged: [] };
  const skip = (reason: string) => {
    plan.skipped[reason] = (plan.skipped[reason] ?? 0) + 1;
  };

  for (const member of members) {
    const to = personEmail(member.person);
    const verification = recipientVerificationOf(member.person);
    const values = mergeValuesFor(member);
    const empty = emptyMergeFields(template, values);
    if (to === undefined) skip('no_email_address');
    else if (findExcludedPartyMatch([String(member.company?.name ?? '')]) !== undefined) skip('excluded_party');
    else if (verification.guessed) skip('guessed_address');
    else if (verification.status !== 'valid') skip(`not_verified_${verification.status}`);
    else if (empty.length > 0) {
      skip('empty_merge_field');
      plan.flagged.push({ personId: member.person.id, emptyMergeFields: empty });
    } else {
      plan.recipients.push({ member, to, verification, subject: renderCampaignText(String(template.subject), values), text: renderCampaignText(String(template.body), values) });
    }
  }
  return plan;
};

type CampaignParts = { template: CrmRecord; list: ContactListDefinition; senderConnectionId: string };

const loadCampaignParts = async (gateway: CrmGateway, campaign: CrmRecord, settings: CampaignSettings): Promise<{ ok: true; parts: CampaignParts } | { ok: false; problems: string[] }> => {
  const problems: string[] = [];
  const template = typeof campaign.templateVersionKey === 'string' ? await gateway.findOneBy('emailTemplate', 'versionKey', campaign.templateVersionKey) : undefined;
  if (template === undefined) problems.push('choose a template version (templateVersionKey)');
  else if (!isTemplateIntact(template)) problems.push(`template ${String(template.versionKey)} is not a published version, or it was edited after publishing`);

  const listRecord = typeof campaign.listKey === 'string' ? await gateway.findOneBy('contactList', 'listKey', campaign.listKey) : undefined;
  const list = listRecord === undefined ? undefined : readContactList(listRecord);
  if (list === undefined) problems.push('choose a contact list (listKey)');
  else if (!list.ok) problems.push(...list.errors);

  const senderConnectionId = typeof campaign.senderConnectionId === 'string' && campaign.senderConnectionId.trim() !== '' ? campaign.senderConnectionId.trim() : settings.senderConnectionId;
  if (senderConnectionId === undefined) problems.push('set a sender (senderConnectionId or CTA_CAMPAIGN_SENDER_CONNECTION_ID)');

  return problems.length > 0 || template === undefined || list === undefined || !list.ok || senderConnectionId === undefined
    ? { ok: false, problems }
    : { ok: true, parts: { template, list: list.definition, senderConnectionId } };
};

// The approval covers this exact combination; changing any part needs a fresh approval.
export const campaignApprovalHash = (campaign: CrmRecord, parts: CampaignParts) =>
  createHash('sha256').update(JSON.stringify({
    templateVersionKey: parts.template.versionKey,
    contentHash: templateContentHash(parts.template.subject, parts.template.body),
    audience: audienceSpecHash(parts.list),
    senderConnectionId: parts.senderConnectionId,
    scheduledAt: typeof campaign.scheduledAt === 'string' && campaign.scheduledAt !== '' ? new Date(campaign.scheduledAt).toISOString() : null,
  })).digest('hex');

export type CampaignCheck = {
  audienceSize: number;
  sendable: number;
  skipped: Record<string, number>;
  flaggedEmptyMergeFields: { personId: string; emptyMergeFields: CampaignMergeField[] }[];
  sample: { to: string; subject: string; body: string } | null;
};

const summarise = (plan: AudiencePlan): CampaignCheck => ({
  audienceSize: plan.audienceSize,
  sendable: plan.recipients.length,
  skipped: plan.skipped,
  flaggedEmptyMergeFields: plan.flagged.slice(0, 20),
  sample: plan.recipients[0] === undefined ? null : { to: plan.recipients[0].to, subject: plan.recipients[0].subject, body: plan.recipients[0].text },
});

export const checkCampaign = async (gateway: CrmGateway, input: { campaignId: string }, settings: CampaignSettings): Promise<CommandResult<CampaignCheck & { problems: string[] }>> => {
  const campaign = await gateway.findRecord('emailCampaign', input.campaignId);
  if (campaign === undefined) return fail('NOT_FOUND', `Campaign ${input.campaignId} not found`);
  const loaded = await loadCampaignParts(gateway, campaign, settings);
  if (!loaded.ok) return fail('VALIDATION_FAILED', 'Campaign is not ready', { problems: loaded.problems });

  if (loaded.parts.list.kind === 'STATIC' && loaded.parts.list.memberIds.length > settings.maxAudience) {
    return fail('VALIDATION_FAILED', `The list has more than ${settings.maxAudience} people (CTA_CAMPAIGN_MAX_AUDIENCE)`);
  }
  const plan = planAudience(loaded.parts.template, await resolveAudience(gateway, loaded.parts.list));
  const problems = plan.audienceSize > settings.maxAudience ? [`the audience has ${plan.audienceSize} people, over the limit of ${settings.maxAudience} (CTA_CAMPAIGN_MAX_AUDIENCE)`] : [];
  if (plan.recipients.length === 0) problems.push('nobody in the audience can be emailed');
  return { ok: true, ...summarise(plan), problems };
};

export const approveCampaign = async (gateway: CrmGateway, input: { campaignId: string; actor: string }, settings: CampaignSettings, now = new Date()): Promise<CommandResult<CampaignCheck & { approvalHash: string }>> => {
  const campaign = await gateway.findRecord('emailCampaign', input.campaignId);
  if (campaign === undefined) return fail('NOT_FOUND', `Campaign ${input.campaignId} not found`);
  if (campaign.status !== 'DRAFT') return fail('TRANSITION_NOT_ALLOWED', 'Only a draft campaign can be approved');

  const check = await checkCampaign(gateway, input, settings);
  if (!check.ok) return check;
  if (check.problems.length > 0) return fail('VALIDATION_FAILED', 'Campaign cannot be approved', { problems: check.problems });
  const loaded = await loadCampaignParts(gateway, campaign, settings);
  if (!loaded.ok) return fail('VALIDATION_FAILED', 'Campaign is not ready', { problems: loaded.problems });

  const approvalHash = campaignApprovalHash(campaign, loaded.parts);
  const summary: CampaignCheck = { audienceSize: check.audienceSize, sendable: check.sendable, skipped: check.skipped, flaggedEmptyMergeFields: check.flaggedEmptyMergeFields, sample: check.sample };
  await gateway.updateRecord('emailCampaign', campaign.id, {
    status: 'APPROVED', approvalHash, approvedBy: input.actor, approvedAt: now.toISOString(),
    statusNote: `Approved for ${summary.sendable} of ${summary.audienceSize} people`,
  });
  return { ok: true, ...summary, approvalHash };
};

export const cancelCampaign = async (gateway: CrmGateway, input: { campaignId: string; actor: string; reason: string }): Promise<CommandResult<{ campaignId: string }>> => {
  const campaign = await gateway.findRecord('emailCampaign', input.campaignId);
  if (campaign === undefined) return fail('NOT_FOUND', `Campaign ${input.campaignId} not found`);
  if (campaign.status !== 'DRAFT' && campaign.status !== 'APPROVED') return fail('TRANSITION_NOT_ALLOWED', 'A queued campaign is already with the send gateway; only a draft or approved campaign can be cancelled');
  if (!input.reason?.trim()) return fail('MISSING_REQUIRED_FIELDS', 'Give a reason', { missingFields: ['reason'] });
  await gateway.updateRecord('emailCampaign', campaign.id, { status: 'CANCELLED', statusNote: `Cancelled by ${input.actor}: ${input.reason}` });
  return { ok: true, campaignId: campaign.id };
};

export type RunCampaignsResult = { queuedCampaigns: number; emailsQueued: number; approvalsWithdrawn: number; notYetDue: number; retryLater: number };

const withdrawApproval = (gateway: CrmGateway, campaign: CrmRecord, why: string) =>
  gateway.updateRecord('emailCampaign', campaign.id, { status: 'DRAFT', approvalHash: null, approvedBy: null, approvedAt: null, statusNote: `Approval withdrawn: ${why}. Check and approve it again.` });

// Every 15 minutes. The audience is evaluated now, not at approval; each send carries the
// contact's verification evidence and is queued once (stable logical send IDs).
export const runDueCampaigns = async (gateway: CrmGateway, ports: Pick<CampaignPorts, 'queueEmail'>, settings: CampaignSettings, now = new Date()): Promise<RunCampaignsResult> => {
  const result: RunCampaignsResult = { queuedCampaigns: 0, emailsQueued: 0, approvalsWithdrawn: 0, notYetDue: 0, retryLater: 0 };

  for (const campaign of await gateway.listRecordsWhere('emailCampaign', { status: { eq: 'APPROVED' } }, 100)) {
    if (typeof campaign.scheduledAt === 'string' && campaign.scheduledAt !== '' && new Date(campaign.scheduledAt) > now) {
      result.notYetDue += 1;
      continue;
    }
    const loaded = await loadCampaignParts(gateway, campaign, settings);
    if (!loaded.ok || campaignApprovalHash(campaign, loaded.parts) !== campaign.approvalHash) {
      await withdrawApproval(gateway, campaign, loaded.ok ? 'the template, audience, sender or schedule changed after approval' : loaded.problems.join('; '));
      result.approvalsWithdrawn += 1;
      continue;
    }
    const plan = planAudience(loaded.parts.template, await resolveAudience(gateway, loaded.parts.list));
    if (plan.audienceSize > settings.maxAudience) {
      await withdrawApproval(gateway, campaign, `the segment grew to ${plan.audienceSize} people, over the limit of ${settings.maxAudience}`);
      result.approvalsWithdrawn += 1;
      continue;
    }

    let queued = 0;
    const unavailable: Record<string, number> = {};
    for (const recipient of plan.recipients) {
      const outcome = await ports.queueEmail({
        logicalSendId: `campaign:${campaign.id}:${recipient.member.person.id}`,
        to: recipient.to,
        subject: recipient.subject,
        text: recipient.text,
        purpose: 'marketing',
        connectionId: loaded.parts.senderConnectionId,
        listId: loaded.parts.list.listKey,
        campaignId: campaign.id,
        recipientVerification: recipient.verification,
      });
      if (outcome.status === 'queued') queued += 1;
      else unavailable[outcome.reason] = (unavailable[outcome.reason] ?? 0) + 1;
    }
    result.emailsQueued += queued;

    const sendSummary = { at: now.toISOString(), audienceSize: plan.audienceSize, queued, skipped: plan.skipped, flagged: plan.flagged.slice(0, 20), notQueued: unavailable };
    if (Object.keys(unavailable).length > 0) {
      // Stays approved: the next run queues the rest, and repeated send IDs are not sent twice.
      await gateway.updateRecord('emailCampaign', campaign.id, { sendSummary, statusNote: `Send gateway unavailable for ${Object.values(unavailable).reduce((sum, count) => sum + count, 0)} people; retrying` });
      result.retryLater += 1;
    } else {
      await gateway.updateRecord('emailCampaign', campaign.id, { status: 'QUEUED', queuedAt: now.toISOString(), sendSummary, statusNote: `Queued ${queued} emails; the CTA send gateway applies the daily cap and consent at dispatch` });
      result.queuedCampaigns += 1;
    }
  }
  return result;
};

export const updateListMembers = async (gateway: CrmGateway, input: { listId: string; add?: string[]; remove?: string[] }): Promise<CommandResult<{ members: number; notFound: string[] }>> => {
  const list = await gateway.findRecord('contactList', input.listId);
  if (list === undefined) return fail('NOT_FOUND', `List ${input.listId} not found`);
  if (list.kind !== 'STATIC') return fail('TRANSITION_NOT_ALLOWED', 'Only a fixed list has members; a segment is defined by its rule');

  const members = new Set(Array.isArray(list.memberPersonIds) ? (list.memberPersonIds as string[]) : []);
  const notFound: string[] = [];
  const resolve = async (entry: string) => {
    const person = entry.includes('@') ? await gateway.findOneBy('person', 'emails.primaryEmail', entry.trim().toLowerCase()) : await gateway.findRecord('person', entry);
    if (person === undefined) notFound.push(entry);
    return person;
  };
  for (const entry of input.add ?? []) {
    const person = await resolve(entry);
    if (person === undefined) continue;
    const company = typeof person.companyId === 'string' && person.companyId !== '' ? await gateway.findRecord('company', person.companyId) : undefined;
    if (findExcludedPartyMatch([String(company?.name ?? '')]) !== undefined) return fail('ESCALATION_REQUIRED', `Escalate to ${ESCALATION_CONTACT}; not added`);
    members.add(person.id);
  }
  for (const entry of input.remove ?? []) {
    const person = await resolve(entry);
    if (person !== undefined) members.delete(person.id);
  }
  await gateway.updateRecord('contactList', list.id, { memberPersonIds: [...members].sort() });
  return { ok: true, members: members.size, notFound };
};
