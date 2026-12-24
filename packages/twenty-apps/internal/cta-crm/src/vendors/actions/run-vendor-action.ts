import { randomUUID } from 'node:crypto';

import { fail, type CommandFailure, type CommandResult } from 'src/domain/command-result';
import { DuplicateRecordError, type CrmGateway, type CrmRecord } from 'src/domain/crm-gateway.type';
import { ESCALATION_CONTACT, findExcludedPartyMatch } from 'src/domain/excluded-parties';
import { indiaDate } from 'src/domain/product-documents';
import { fingerprint } from 'src/vendors/domain/fingerprint';
import { listOf, textOf } from 'src/vendors/domain/record-values';
import { roleRefusal } from 'src/vendors/domain/vendor-team';
import { VENDOR_SCHEMA, vendorObjectFields, type VendorObjectName } from 'src/vendors/schema/vendor-schema';

import { parseActionInput } from './action-input';
import type { ActionContext, ActionLogEntry, ActionPlan, VendorAction, VendorActionRequest, VendorActionResult } from './vendor-action.types';

const KEPT_LOG_ENTRIES = 40;
const NUMBER_ATTEMPTS = 6;

const isFailure = (value: ActionPlan | CommandFailure): value is CommandFailure => 'ok' in value && value.ok === false;

export const logEntryHash = (entry: ActionLogEntry) => fingerprint(entry);

export const decisionRecord = (objectName: VendorObjectName, recordId: string, entry: ActionLogEntry) => ({
  name: `${entry.message}`.slice(0, 250),
  createKey: `${objectName}:${recordId}@${entry.versionAfter}`,
  action: entry.action,
  subjectObject: objectName,
  subjectId: recordId,
  fromStatus: entry.fromStatus,
  toStatus: entry.toStatus,
  versionAfter: entry.versionAfter,
  actor: entry.actor,
  actorName: entry.actorName,
  reason: entry.reason,
  policyKey: entry.policyKey,
  evidence: entry.evidence ?? null,
  entryHash: logEntryHash(entry),
  decidedAt: entry.at,
  // A new vendor learns its own ID only now; the fingerprint stays the one of the logged entry.
  vendorId: entry.vendorId ?? (objectName === 'vendor' ? recordId : null),
});

// The history row is a copy of what the record itself already holds, so writing it twice is harmless.
export const writeDecision = async (gateway: CrmGateway, objectName: VendorObjectName, recordId: string, entry: ActionLogEntry) => {
  try {
    await gateway.createRecord('vendorDecision', decisionRecord(objectName, recordId, entry));
    return true;
  } catch (error) {
    if (error instanceof DuplicateRecordError) return false;
    throw error;
  }
};

const nextNumber = async (gateway: CrmGateway, objectName: VendorObjectName, prefix: string, year: string, skip: number) => {
  const stem = `${prefix}-${year}-`;
  const taken = (await gateway.searchRecords(objectName, 'number', stem, 200)).map((record) => Number(String(record.number ?? '').slice(stem.length))).filter(Number.isFinite);
  return `${stem}${String(Math.max(0, ...taken) + 1 + skip).padStart(4, '0')}`;
};

const resultFrom = (objectName: VendorObjectName, recordId: string, entry: ActionLogEntry, isRepeat: boolean): CommandResult<VendorActionResult> => ({
  ok: true,
  objectName,
  recordId,
  version: entry.versionAfter,
  isRepeat,
  message: entry.message,
  data: entry.data,
});

const KEY_REUSED = 'This request was already used for something different. Start again';

const createWithPlan = async (action: VendorAction, plan: ActionPlan, entry: ActionLogEntry, context: ActionContext, requestKey: string | undefined): Promise<CommandResult<VendorActionResult>> => {
  const { gateway, now } = context;
  const create = plan.create as NonNullable<ActionPlan['create']>;
  const createKey = create.key ?? requestKey ?? randomUUID();
  const prefix = VENDOR_SCHEMA[action.objectName].numberPrefix;
  const answerForExisting = (existing: CrmRecord): CommandResult<VendorActionResult> => {
    const first = listOf<ActionLogEntry>(existing.actionLog)[0];
    if (first !== undefined && first.fingerprint === entry.fingerprint) return resultFrom(action.objectName, existing.id, first, true);
    return create.key === undefined ? fail('VALIDATION_FAILED', KEY_REUSED) : fail('VALIDATION_FAILED', create.duplicateMessage ?? `${create.label} is already recorded`, { recordId: existing.id });
  };

  const existing = await gateway.findOneBy(action.objectName, 'createKey', createKey);
  if (existing !== undefined) return answerForExisting(existing);

  for (let attempt = 0; attempt < NUMBER_ATTEMPTS; attempt += 1) {
    const number = prefix === undefined ? undefined : await nextNumber(gateway, action.objectName, prefix, indiaDate(now).slice(0, 4), attempt);
    const name = number === undefined ? create.label : `${number} · ${create.label}`;
    try {
      const created = await gateway.createRecord(action.objectName, {
        ...create.data,
        name: name.slice(0, 250),
        ...(number === undefined ? {} : { number }),
        createKey,
        stateVersion: 1,
        actionLog: [entry],
      });
      await writeDecision(gateway, action.objectName, created.id, entry);
      await plan.after?.(created.id);
      return resultFrom(action.objectName, created.id, entry, false);
    } catch (error) {
      if (!(error instanceof DuplicateRecordError)) throw error;
      const raced = await gateway.findOneBy(action.objectName, 'createKey', createKey);
      if (raced !== undefined) return answerForExisting(raced);
    }
  }
  return fail('VERSION_CONFLICT', 'Several people added records at the same moment; try again');
};

const excludedPartyFailure = (values: readonly unknown[]) =>
  findExcludedPartyMatch(values.map((value) => (typeof value === 'string' ? value : undefined))) === undefined
    ? undefined
    : fail('ESCALATION_REQUIRED', `Escalate to ${ESCALATION_CONTACT}; nothing was recorded`);

// Every change to a vendor record passes here: excluded party, repeat detection, version, status,
// role, the action's own rules, then one versioned write that carries its own history entry.
export const runVendorAction = async (actions: readonly VendorAction[], request: VendorActionRequest, context: ActionContext): Promise<CommandResult<VendorActionResult>> => {
  const action = actions.find((candidate) => candidate.name === request.action);
  if (action === undefined) return fail('VALIDATION_FAILED', `There is no vendor step called ${request.action}`);

  const excluded = excludedPartyFailure(Object.values(request.input ?? {}));
  if (excluded !== undefined) return excluded;

  const parsed = parseActionInput(action.fields, request.input ?? {});
  if (!parsed.ok) return parsed;

  const { gateway, actor, now } = context;
  const requestKey = textOf(request.requestKey);
  const requestFingerprint = fingerprint({ action: action.name, recordId: request.recordId ?? null, input: parsed.input });
  const hasStatus = vendorObjectFields(action.objectName).some((spec) => spec.name === 'status');
  const buildEntry = (plan: ActionPlan, record: CrmRecord | undefined, versionAfter: number): ActionLogEntry => ({
    requestKey: requestKey ?? null,
    action: action.name,
    fingerprint: requestFingerprint,
    at: now.toISOString(),
    actor: actor.id,
    actorName: actor.name,
    versionAfter,
    fromStatus: hasStatus ? (textOf(record?.status) ?? null) : null,
    toStatus: hasStatus ? (textOf(plan.patch?.status) ?? textOf(plan.create?.data.status) ?? textOf(record?.status) ?? null) : null,
    reason: plan.reason ?? null,
    policyKey: plan.policyKey ?? null,
    evidence: plan.evidence ?? null,
    vendorId: plan.vendorId ?? textOf(plan.create?.data.vendorId) ?? textOf(record?.vendorId) ?? (action.objectName === 'vendor' ? (record?.id ?? null) : null),
    message: plan.message,
    data: plan.data ?? {},
  });

  if (action.kind === 'create') {
    const refusal = action.role === undefined ? undefined : roleRefusal(actor, context.team, action.role);
    if (refusal !== undefined) return fail('NOT_PERMITTED', refusal);
    const plan = await action.run({ record: { id: '' }, input: parsed.input, context });
    if (isFailure(plan)) return plan;
    return createWithPlan(action, plan, buildEntry(plan, undefined, 1), context, requestKey);
  }

  const record = request.recordId === undefined ? undefined : await gateway.findRecord(action.objectName, request.recordId);
  if (record === undefined) return fail('NOT_FOUND', `${VENDOR_SCHEMA[action.objectName].label} not found`);
  const excludedRecord = excludedPartyFailure([record.name, record.legalName]);
  if (excludedRecord !== undefined) return excludedRecord;

  const log = listOf<ActionLogEntry>(record.actionLog);
  const earlier = requestKey === undefined ? undefined : log.find((entry) => entry.requestKey === requestKey);
  if (earlier !== undefined) return earlier.fingerprint === requestFingerprint ? resultFrom(action.objectName, record.id, earlier, true) : fail('VALIDATION_FAILED', KEY_REUSED);

  const version = Number(record.stateVersion ?? 1);
  if (request.expectedVersion !== undefined && request.expectedVersion !== version) return fail('VERSION_CONFLICT', 'Someone changed this record since you opened it. Reload and try again', { currentVersion: version });
  if (action.from !== undefined && !action.from.includes(String(record.status))) {
    return fail('TRANSITION_NOT_ALLOWED', `"${action.label}" is not possible while the status is ${String(record.status).toLowerCase().replace(/_/g, ' ')}`);
  }
  const refusal = action.role === undefined ? undefined : roleRefusal(actor, context.team, action.role);
  if (refusal !== undefined) return fail('NOT_PERMITTED', refusal);

  const plan = await action.run({ record, input: parsed.input, context });
  if (isFailure(plan)) return plan;
  const blocked = await plan.before?.(record.id);
  if (blocked !== undefined) return blocked;

  const entry = buildEntry(plan, record, version + 1);
  const isSaved = await gateway.compareAndSetRecord(action.objectName, record.id, 'stateVersion', version, {
    ...(plan.patch ?? {}),
    stateVersion: version + 1,
    actionLog: [...log, entry].slice(-KEPT_LOG_ENTRIES),
  });
  if (!isSaved) return fail('VERSION_CONFLICT', 'Someone else changed this record at the same moment. Reload and try again');

  await writeDecision(gateway, action.objectName, record.id, entry);
  await plan.after?.(record.id);
  return resultFrom(action.objectName, record.id, entry, false);
};

const RESERVATION_ATTEMPTS = 6;

// Safe change of a counter on a shared record: read, compute, write only if nobody else wrote.
export const updateSharedRecord = async (
  gateway: CrmGateway,
  objectName: VendorObjectName,
  recordId: string,
  compute: (record: CrmRecord) => Record<string, unknown> | CommandFailure | undefined,
): Promise<CommandFailure | undefined> => {
  for (let attempt = 0; attempt < RESERVATION_ATTEMPTS; attempt += 1) {
    const record = await gateway.findRecord(objectName, recordId);
    if (record === undefined) return fail('NOT_FOUND', `${VENDOR_SCHEMA[objectName].label} not found`);
    const change = compute(record);
    if (change === undefined) return undefined;
    if ('ok' in change && change.ok === false) return change as CommandFailure;
    const version = Number(record.stateVersion ?? 1);
    if (await gateway.compareAndSetRecord(objectName, recordId, 'stateVersion', version, { ...change, stateVersion: version + 1 })) return undefined;
  }
  return fail('VERSION_CONFLICT', `${VENDOR_SCHEMA[objectName].label} is being changed by someone else; try again`);
};
