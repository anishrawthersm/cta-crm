import { randomUUID } from 'node:crypto';

import {
  DuplicateRecordError,
  type CrmGateway,
  type CrmObjectName,
  type CrmRecord,
} from '../crm-gateway.type';
import { VENDOR_OBJECT_NAMES, vendorUniqueFields } from 'src/vendors/schema/vendor-schema';

const UNIQUE_FIELDS: Partial<Record<CrmObjectName, string[]>> = {
  ...Object.fromEntries(VENDOR_OBJECT_NAMES.map((objectName) => [objectName, vendorUniqueFields(objectName)])),
  opportunity: ['sourceEnquiryKey'],
  enquiry: ['sourceMessageId'],
  person: ['emails.primaryEmail'],
  supplierQuote: ['sourceReference'],
  orderRequest: ['requestKey'],
  serviceCase: ['caseKey'],
  sequence: ['versionKey'],
  sequenceEnrollment: ['enrollmentKey'],
  buyingRole: ['roleKey'],
  contactList: ['listKey'],
  emailTemplate: ['versionKey'],
  productDocument: ['versionKey'],
  productDocumentLink: ['linkKey'],
};

const readPath = (record: CrmRecord, path: string): unknown =>
  path.split('.').reduce<unknown>(
    (value, key) => (value !== null && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined),
    record,
  );

const isBlank = (value: unknown) => value === null || value === undefined || value === '';

// Mirrors the Twenty behaviours the commands rely on: unique fields, version-filtered
// updates and merge (survivor wins conflicts, blanks filled, relations re-pointed).
export class InMemoryCrmGateway implements CrmGateway {
  readonly tables = new Map<CrmObjectName, Map<string, CrmRecord>>();
  // Lets tests interleave a competing write between a read and its compare-and-set.
  beforeCompareAndSet: (() => Promise<void>) | undefined;

  table(objectName: CrmObjectName): Map<string, CrmRecord> {
    let table = this.tables.get(objectName);
    if (table === undefined) {
      table = new Map();
      this.tables.set(objectName, table);
    }
    return table;
  }

  all(objectName: CrmObjectName): CrmRecord[] {
    return [...this.table(objectName).values()];
  }

  seed(objectName: CrmObjectName, record: Omit<CrmRecord, 'id'> & { id?: string }): CrmRecord {
    const stored = { createdAt: new Date().toISOString(), ...record, id: record.id ?? randomUUID() } as CrmRecord;
    this.table(objectName).set(stored.id, stored);
    return stored;
  }

  async findRecord(objectName: CrmObjectName, id: string) {
    const record = this.table(objectName).get(id);
    return record === undefined ? undefined : { ...record };
  }

  async findRecords(objectName: CrmObjectName, ids: string[]) {
    return ids.flatMap((id) => {
      const record = this.table(objectName).get(id);
      return record === undefined ? [] : [{ ...record }];
    });
  }

  async listRecords(objectName: CrmObjectName, limit: number) {
    return this.all(objectName).slice(0, limit).map((record) => ({ ...record }));
  }

  async searchRecords(objectName: CrmObjectName, field: string, text: string, limit: number) {
    const needle = text.toLowerCase();
    return this.all(objectName)
      .filter((record) => String(readPath(record, field) ?? '').toLowerCase().includes(needle))
      .reverse()
      .slice(0, limit)
      .map((record) => ({ ...record }));
  }

  async deleteRecord(objectName: CrmObjectName, id: string) {
    this.table(objectName).delete(id);
  }

  async listRecordsWhere(objectName: CrmObjectName, filter: Record<string, { eq: unknown }>, limit: number) {
    return this.all(objectName)
      .filter((record) => Object.entries(filter).every(([field, condition]) => readPath(record, field) === condition.eq))
      .slice(0, limit)
      .map((record) => ({ ...record }));
  }

  async updateRecord(objectName: CrmObjectName, id: string, patch: Record<string, unknown>) {
    const record = this.table(objectName).get(id);
    if (record !== undefined) {
      this.table(objectName).set(id, { ...record, ...patch });
    }
  }

  async findOneBy(objectName: CrmObjectName, field: string, value: string) {
    const record = this.all(objectName).find((candidate) => readPath(candidate, field) === value);
    return record === undefined ? undefined : { ...record };
  }

  async createRecord(objectName: CrmObjectName, data: Record<string, unknown>) {
    for (const field of UNIQUE_FIELDS[objectName] ?? []) {
      const value = readPath(data as CrmRecord, field);
      if (!isBlank(value) && this.all(objectName).some((record) => readPath(record, field) === value)) {
        throw new DuplicateRecordError(objectName);
      }
    }
    return this.seed(objectName, data);
  }

  async compareAndSetRecord(
    objectName: CrmObjectName,
    id: string,
    versionField: string,
    expectedVersion: number,
    patch: Record<string, unknown>,
  ) {
    await this.beforeCompareAndSet?.();
    const record = this.table(objectName).get(id);
    if (record === undefined || Number(record[versionField] ?? 1) !== expectedVersion) {
      return false;
    }
    this.table(objectName).set(id, { ...record, ...patch });
    return true;
  }

  async mergeRecords(objectName: 'company' | 'person', ids: string[], conflictPriorityIndex: number, dryRun: boolean) {
    const records = ids.map((id) => this.table(objectName).get(id) as CrmRecord);
    const survivor = records[conflictPriorityIndex] as CrmRecord;
    const merged: CrmRecord = { ...survivor };

    for (const record of records) {
      for (const [key, value] of Object.entries(record)) {
        if (isBlank(merged[key]) && !isBlank(value)) {
          merged[key] = value;
        }
      }
    }
    if (dryRun) {
      return merged;
    }

    const mergedAwayIds = new Set(ids.filter((id) => id !== survivor.id));
    for (const table of this.tables.values()) {
      for (const record of table.values()) {
        for (const [key, value] of Object.entries(record)) {
          if (key.endsWith('Id') && typeof value === 'string' && mergedAwayIds.has(value)) {
            record[key] = survivor.id;
          }
        }
      }
    }
    for (const id of mergedAwayIds) {
      this.table(objectName).delete(id);
    }
    this.table(objectName).set(survivor.id, merged);
    return merged;
  }
}
