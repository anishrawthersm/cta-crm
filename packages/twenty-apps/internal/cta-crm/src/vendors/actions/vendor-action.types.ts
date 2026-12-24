import type { CommandFailure } from 'src/domain/command-result';
import type { CrmGateway, CrmRecord } from 'src/domain/crm-gateway.type';
import type { SelectOptionSpec } from 'src/constants/build-select-options';
import type { Actor, TeamRole, VendorTeam } from 'src/vendors/domain/vendor-team';
import type { VendorObjectName } from 'src/vendors/schema/vendor-schema';

export type VendorSettings = {
  fxRatesToInr: Readonly<Record<string, number>>;
  // The day the rates were set; foreign prices are not compared without it.
  fxRatesAsOf?: string;
  buyingEntity: string;
  deliverySites: readonly string[];
};

export type ActionContext = { gateway: CrmGateway; actor: Actor; team: VendorTeam; settings: VendorSettings; now: Date };

export type ActionField = {
  name: string;
  label: string;
  type: 'text' | 'longText' | 'number' | 'date' | 'select' | 'record' | 'boolean';
  isRequired?: boolean;
  options?: readonly SelectOptionSpec[];
  // For type "record": what may be picked.
  target?: VendorObjectName | 'company' | 'product' | 'supplierQuote';
  help?: string;
  maxLength?: number;
  // The record field whose value fills the form first.
  prefillFrom?: string;
};

export type ActionInput = Record<string, string | number | boolean | undefined>;

export type ActionPlan = {
  message: string;
  patch?: Record<string, unknown>;
  // Create actions only: the record's fields and the key that makes a repeat find it again.
  create?: { data: Record<string, unknown>; key?: string; label: string; duplicateMessage?: string };
  data?: Record<string, unknown>;
  reason?: string;
  policyKey?: string;
  evidence?: unknown;
  vendorId?: string | null;
  // Writes to a parent record that must succeed first. Keyed by this record's ID, so a retry is harmless.
  before?: (recordId: string) => Promise<CommandFailure | undefined>;
  // Follow-on updates that can be repeated safely.
  after?: (recordId: string) => Promise<void>;
};

export type VendorAction = {
  name: string;
  label: string;
  objectName: VendorObjectName;
  kind: 'create' | 'change';
  // Statuses in which a change is offered and allowed; missing means any.
  from?: readonly string[];
  role?: TeamRole;
  isRisky?: boolean;
  help?: string;
  fields: readonly ActionField[];
  isAvailable?: (record: CrmRecord) => boolean;
  run: (args: { record: CrmRecord; input: ActionInput; context: ActionContext }) => Promise<ActionPlan | CommandFailure>;
};

export type ActionLogEntry = {
  requestKey: string | null;
  action: string;
  fingerprint: string;
  at: string;
  actor: string;
  actorName: string;
  versionAfter: number;
  fromStatus: string | null;
  toStatus: string | null;
  reason: string | null;
  policyKey: string | null;
  evidence: unknown;
  vendorId: string | null;
  message: string;
  data: Record<string, unknown>;
};

export type VendorActionRequest = {
  action: string;
  recordId?: string;
  input?: Record<string, unknown>;
  requestKey?: string;
  expectedVersion?: number;
};

export type VendorActionResult = { recordId: string; objectName: VendorObjectName; version: number; isRepeat: boolean; message: string; data: Record<string, unknown> };
