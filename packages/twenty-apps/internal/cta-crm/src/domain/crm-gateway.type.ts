import type { VendorObjectName } from 'src/vendors/schema/vendor-schema';

export type CrmObjectName =
  | VendorObjectName
  | 'workspaceMember'
  | 'company'
  | 'person'
  | 'opportunity'
  | 'enquiry'
  | 'quotation'
  | 'product'
  | 'supplierQuote'
  | 'stageTransition'
  | 'mergeAudit'
  | 'note'
  | 'orderRequest'
  | 'serviceCase'
  | 'sequence'
  | 'sequenceEnrollment'
  | 'task'
  | 'commandLog'
  | 'buyingRole'
  | 'interaction'
  | 'contactList'
  | 'emailTemplate'
  | 'emailCampaign'
  | 'productDocument'
  | 'productDocumentLink';

export type CrmRecord = { id: string } & Record<string, unknown>;

export class DuplicateRecordError extends Error {
  constructor(readonly objectName: CrmObjectName) {
    super(`A ${objectName} with the same unique value already exists`);
    this.name = 'DuplicateRecordError';
  }
}

// Narrow port to Twenty's API so domain commands stay testable without a server.
export type CrmGateway = {
  findRecord(objectName: CrmObjectName, id: string): Promise<CrmRecord | undefined>;
  findRecords(objectName: CrmObjectName, ids: string[]): Promise<CrmRecord[]>;
  listRecords(objectName: CrmObjectName, limit: number): Promise<CrmRecord[]>;
  // Equality filters only, e.g. { status: { eq: 'SENT' } }.
  listRecordsWhere(objectName: CrmObjectName, filter: Record<string, { eq: unknown }>, limit: number): Promise<CrmRecord[]>;
  // Plain field update for derived data; status changes go through transitionRecord.
  updateRecord(objectName: CrmObjectName, id: string, patch: Record<string, unknown>): Promise<void>;
  findOneBy(
    objectName: CrmObjectName,
    field: string,
    value: string,
  ): Promise<CrmRecord | undefined>;
  // Throws DuplicateRecordError when a unique field already holds the value.
  createRecord(objectName: CrmObjectName, data: Record<string, unknown>): Promise<CrmRecord>;
  // Updates only if the version field still equals expectedVersion; false means someone else won.
  compareAndSetRecord(
    objectName: CrmObjectName,
    id: string,
    versionField: string,
    expectedVersion: number,
    patch: Record<string, unknown>,
  ): Promise<boolean>;
  // Case-insensitive "contains" search on one text field (e.g. name), newest first.
  searchRecords(objectName: CrmObjectName, field: string, text: string, limit: number): Promise<CrmRecord[]>;
  // Soft delete; used only to undo a record the command layer just created.
  deleteRecord(objectName: CrmObjectName, id: string): Promise<void>;
  mergeRecords(
    objectName: 'company' | 'person',
    ids: string[],
    conflictPriorityIndex: number,
    dryRun: boolean,
  ): Promise<CrmRecord>;
};
