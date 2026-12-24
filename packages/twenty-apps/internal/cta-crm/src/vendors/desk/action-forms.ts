import type { CrmRecord } from 'src/domain/crm-gateway.type';
import { VENDOR_ACTIONS } from 'src/vendors/actions';
import type { ActionContext, ActionField, VendorAction } from 'src/vendors/actions/vendor-action.types';
import { roleRefusal } from 'src/vendors/domain/vendor-team';
import type { VendorObjectName } from 'src/vendors/schema/vendor-schema';

export type FormField = { name: string; label: string; type: ActionField['type']; isRequired: boolean; options?: [string, string][]; suggestions?: string[]; target?: string; help?: string; value?: string };
export type ActionForm = { name: string; label: string; objectName: VendorObjectName; kind: 'create' | 'change'; isRisky: boolean; help?: string; refusal?: string; fields: FormField[] };

const valueFor = (field: ActionField, record: CrmRecord | undefined, preset: Record<string, string>): string | undefined => {
  const value = preset[field.name] ?? (field.prefillFrom === undefined ? undefined : record?.[field.prefillFrom]);
  if (value === undefined || value === null || value === '') return undefined;
  return field.type === 'date' ? String(value).slice(0, 10) : String(value);
};

const toForm = (action: VendorAction, context: ActionContext, record?: CrmRecord, preset: Record<string, string> = {}): ActionForm => {
  const refusal = action.role === undefined ? undefined : roleRefusal(context.actor, context.team, action.role);
  return {
    name: action.name,
    label: action.label,
    objectName: action.objectName,
    kind: action.kind,
    isRisky: action.isRisky === true,
    ...(action.help === undefined ? {} : { help: action.help }),
    ...(refusal === undefined ? {} : { refusal }),
    fields: action.fields.map((field) => {
      const value = valueFor(field, record, preset);
      return {
        name: field.name,
        label: field.label,
        type: field.type,
        isRequired: field.isRequired === true,
        ...(field.options === undefined ? {} : { options: field.options.map(([option, label]): [string, string] => [option, label]) }),
        ...(field.name === 'deliverySite' && context.settings.deliverySites.length > 0 ? { suggestions: [...context.settings.deliverySites] } : {}),
        ...(field.target === undefined ? {} : { target: field.target }),
        ...(field.help === undefined ? {} : { help: field.help }),
        ...(value === undefined ? {} : { value }),
      };
    }),
  };
};

export const createForms = (context: ActionContext, names?: readonly string[], preset: Record<string, string> = {}): ActionForm[] =>
  VENDOR_ACTIONS.filter((action) => action.kind === 'create' && (names === undefined || names.includes(action.name))).map((action) => toForm(action, context, undefined, preset));

export const changeForms = (objectName: VendorObjectName, record: CrmRecord, context: ActionContext): ActionForm[] =>
  VENDOR_ACTIONS.filter((action) => action.kind === 'change' && action.objectName === objectName && (action.from === undefined || action.from.includes(String(record.status))) && (action.isAvailable?.(record) ?? true)).map((action) => toForm(action, context, record));

// What usually comes next for a record of this kind, with the link already filled in.
const FOLLOW_UPS: Partial<Record<VendorObjectName, { field: string; names: readonly string[] }>> = {
  vendor: { field: 'vendorId', names: ['request-approval', 'add-evidence', 'receive-sample', 'open-issue', 'start-agreement', 'request-payee-change', 'draft-scorecard'] },
  vendorApproval: { field: 'vendorApprovalId', names: ['raise-order'] },
  priceRequest: { field: 'priceRequestId', names: ['propose-award'] },
  vendorAward: { field: 'vendorAwardId', names: ['raise-order'] },
  purchaseOrder: { field: 'purchaseOrderId', names: ['receive-goods', 'record-bill'] },
  materialLot: { field: 'materialLotId', names: ['open-issue'] },
  vendorAgreement: { field: 'vendorAgreementId', names: ['raise-order'] },
};

const FOLLOW_UP_STATUSES: Partial<Record<VendorObjectName, readonly string[]>> = {
  vendorApproval: ['ACTIVE'],
  priceRequest: ['CLOSED'],
  vendorAward: ['APPROVED'],
  purchaseOrder: ['ISSUED', 'ACKNOWLEDGED', 'PART_RECEIVED', 'RECEIVED', 'CLOSED'],
  vendorAgreement: ['EXECUTED'],
};

export const followUpForms = (objectName: VendorObjectName, record: CrmRecord, context: ActionContext): ActionForm[] => {
  const followUp = FOLLOW_UPS[objectName];
  const statuses = FOLLOW_UP_STATUSES[objectName];
  if (followUp === undefined || (statuses !== undefined && !statuses.includes(String(record.status)))) return [];
  return createForms(context, followUp.names, { [followUp.field]: record.id, ...(typeof record.vendorId === 'string' ? { vendorId: record.vendorId } : {}) });
};

// The step a record is really waiting for, by status. Only this one is shown as the main button.
const MAIN_STEPS: Partial<Record<VendorObjectName, Record<string, readonly string[]>>> = {
  vendor: { UNVERIFIED: ['check-identity'], MISMATCH: ['check-identity'], VERIFIED: ['request-approval'] },
  vendorApproval: { DRAFT: ['submit-approval'], IN_REVIEW: ['approve-vendor'], ACTIVE: ['raise-order'], SUSPENDED: ['settle-exit-step', 'review-again'] },
  vendorEvidence: { SUBMITTED: ['verify-evidence'] },
  vendorPolicy: { DRAFT: ['publish-policy', 'try-policy'] },
  priceRequest: { DRAFT: ['open-price-request'], OPEN: ['record-bid'], CLOSED: ['propose-award'] },
  vendorAward: { PROPOSED: ['approve-award'], APPROVED: ['raise-order'] },
  purchaseOrder: { DRAFT: ['approve-order'], APPROVED: ['record-order-sent'], ISSUED: ['record-acknowledgement'], ACKNOWLEDGED: ['receive-goods'], PART_RECEIVED: ['receive-goods'], RECEIVED: ['record-bill'] },
  qualitySpec: { DRAFT: ['approve-spec', 'set-limit'] },
  vendorIssue: { OPEN: ['contain-issue'], CONTAINED: ['plan-fix'], ACTION_PLANNED: ['confirm-fix'], ACTION_DONE: ['check-effect'] },
  vendorAgreement: { DRAFT: ['record-signing', 'edit-agreement'], EXECUTED: ['decide-renewal'] },
  payeeChange: { REQUESTED: ['confirm-payee'], VERIFIED: ['approve-payee'], FIRST_APPROVED: ['approve-payee'] },
  vendorBill: { MATCHED: ['approve-bill'], HELD: ['settle-credit', 'approve-bill', 'match-again'], APPROVED: ['record-payment'], DISPUTED: ['match-again'] },
  vendorScorecard: { DRAFT: ['publish-scorecard', 'refresh-scorecard'], PUBLISHED: ['settle-measure', 'check-improvement'] },
};

export const mainStep = (objectName: VendorObjectName, record: CrmRecord, forms: readonly ActionForm[], now: Date): string | null => {
  const status = String(objectName === 'vendor' ? record.identityStatus : record.status);
  const allowed = forms.filter((form) => form.refusal === undefined).map((form) => form.name);
  if (objectName === 'materialLot' && status === 'QUARANTINE') return allowed.find((name) => name === (record.testVerdict === 'PASS' ? 'release-lot' : record.testVerdict === 'FAIL' ? 'reject-lot' : 'record-test')) ?? null;
  if (objectName === 'priceRequest' && status === 'OPEN' && Date.parse(String(record.closesAt)) < now.getTime()) return 'close-price-request';
  return MAIN_STEPS[objectName]?.[status]?.find((name) => allowed.includes(name)) ?? null;
};
