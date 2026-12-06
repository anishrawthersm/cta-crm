import { fail, type CommandResult } from './command-result';
import type { CrmGateway, CrmRecord } from './crm-gateway.type';
import { ESCALATION_CONTACT, findExcludedPartyMatch } from './excluded-parties';

export type MergeRecordsInput = {
  objectName: 'company' | 'person';
  recordIds: string[];
  survivorId: string;
  actor: string;
  reason?: string;
  dryRun?: boolean;
};

export type MergeRecordsData = {
  survivorId: string;
  dryRun: boolean;
  preview?: CrmRecord;
  mergeAuditId?: string;
};

const nested = (record: CrmRecord, path: string): unknown =>
  path.split('.').reduce<unknown>(
    (value, key) => (value !== null && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined),
    record,
  );

const displayName = (record: CrmRecord): string => {
  const name = record.name;

  if (name !== null && typeof name === 'object') {
    const { firstName, lastName } = name as { firstName?: string; lastName?: string };

    return [firstName, lastName].filter(Boolean).join(' ');
  }

  return String(name ?? '');
};

// Identifiers of every input record, kept so merged-away IDs, domains, GSTINs and emails stay findable.
const preservedIdentifiers = (objectName: 'company' | 'person', records: CrmRecord[]) =>
  records.map((record) =>
    objectName === 'company'
      ? {
          id: record.id,
          name: displayName(record),
          domain: nested(record, 'domainName.primaryLinkUrl') ?? null,
          gstin: record.gstin ?? null,
        }
      : {
          id: record.id,
          name: displayName(record),
          email: nested(record, 'emails.primaryEmail') ?? null,
          phone: nested(record, 'phones.primaryPhoneNumber') ?? null,
        },
  );

export const mergeRecords = async (
  gateway: CrmGateway,
  input: MergeRecordsInput,
  now: Date = new Date(),
): Promise<CommandResult<MergeRecordsData>> => {
  const recordIds = [...new Set(input.recordIds)];

  if (recordIds.length < 2) {
    return fail('VALIDATION_FAILED', 'Select at least two different records to merge');
  }

  const conflictPriorityIndex = recordIds.indexOf(input.survivorId);

  if (conflictPriorityIndex === -1) {
    return fail('VALIDATION_FAILED', 'The surviving record must be one of the merged records');
  }

  const records = await gateway.findRecords(input.objectName, recordIds);

  if (records.length !== recordIds.length) {
    return fail('NOT_FOUND', 'One or more records to merge were not found');
  }
  if (findExcludedPartyMatch(records.map(displayName)) !== undefined) {
    return fail('ESCALATION_REQUIRED', `Merging these records must be escalated to ${ESCALATION_CONTACT}`);
  }

  const dryRun = input.dryRun === true;
  const merged = await gateway.mergeRecords(input.objectName, recordIds, conflictPriorityIndex, dryRun);

  if (dryRun) {
    // Twenty's dry-run preview carries a synthetic ID, so report the chosen survivor.
    return { ok: true, survivorId: input.survivorId, dryRun, preview: merged };
  }

  const audit = await gateway.createRecord('mergeAudit', {
    name: `${input.objectName}: ${records.map(displayName).join(' + ')}`,
    objectName: input.objectName,
    survivorId: merged.id,
    mergedRecordIds: recordIds.filter((id) => id !== merged.id),
    preservedIdentifiers: preservedIdentifiers(input.objectName, records),
    actor: input.actor,
    reason: input.reason ?? null,
    mergedAt: now.toISOString(),
  });

  return { ok: true, survivorId: merged.id, dryRun, mergeAuditId: audit.id };
};
