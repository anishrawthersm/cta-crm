import { fail, type CommandFailure } from 'src/domain/command-result';
import type { CrmObjectName } from 'src/domain/crm-gateway.type';
import { indiaDate } from 'src/domain/product-documents';
import type { ActionContext } from 'src/vendors/actions/vendor-action.types';
import { nameOf } from 'src/vendors/domain/record-values';
import { hasRole, ROLE_LABELS, TEAM_ROLES, type TeamRole } from 'src/vendors/domain/vendor-team';
import { VENDOR_OBJECT_NAMES, type VendorObjectName } from 'src/vendors/schema/vendor-schema';

import { createForms, type ActionForm } from './action-forms';
import { loadDeskData } from './desk-data';
import { buildRecordPanel, type RecordPanel } from './record-panel';
import { buildAuditFile, buildVendorReport, type AuditFile, type VendorReport } from './vendor-report';
import { findSuppliers, pickRecords, type PickOption, type SupplierMatch } from './vendor-search';
import { buildWorkList, type WorkItem } from './work-list';

export type DeskRequest =
  | { view: 'home' }
  | { view: 'record'; objectName: string; recordId: string }
  | { view: 'company'; companyId: string }
  // For a tab that only knows a record ID.
  | { view: 'locate'; recordId: string }
  | { view: 'pick'; target: string; query?: string; chosen?: Record<string, string> }
  | { view: 'suppliers'; productId: string }
  | { view: 'report' }
  | { view: 'history'; vendorId: string };

export type DeskHome = { ok: true; view: 'home'; userName: string; roles: TeamRole[]; missingRoles: string[]; work: WorkItem[]; create: ActionForm[] };
export type DeskRecord = { ok: true; view: 'record'; panel: RecordPanel };
export type DeskCompany = { ok: true; view: 'company'; panel: RecordPanel | null; create: ActionForm[] };
export type DeskAnswer =
  | DeskHome
  | DeskRecord
  | DeskCompany
  | { ok: true; view: 'locate'; found: DeskRecord | DeskCompany }
  | { ok: true; view: 'pick'; options: PickOption[] }
  | { ok: true; view: 'suppliers'; suppliers: SupplierMatch[] }
  | { ok: true; view: 'report'; report: VendorReport }
  | { ok: true; view: 'history'; file: AuditFile }
  | CommandFailure;

const PICKABLE: readonly CrmObjectName[] = ['company', 'product', 'supplierQuote', ...VENDOR_OBJECT_NAMES];
const isVendorObject = (name: string): name is VendorObjectName => (VENDOR_OBJECT_NAMES as readonly string[]).includes(name);

const companyAnswer = async (companyId: string, context: ActionContext): Promise<DeskCompany> => {
  const vendor = (await context.gateway.listRecordsWhere('vendor', { companyId: { eq: companyId } }, 1))[0];
  const panel = vendor === undefined ? undefined : await buildRecordPanel('vendor', vendor.id, context);
  return { ok: true, view: 'company', panel: panel ?? null, create: vendor === undefined ? createForms(context, ['create-vendor'], { companyId }) : [] };
};

export const answerDeskRequest = async (request: DeskRequest, context: ActionContext): Promise<DeskAnswer> => {
  const { gateway, actor, team, now } = context;
  if (!actor.isPerson) return fail('NOT_PERMITTED', 'The vendor desk is for signed-in people');
  const today = indiaDate(now);

  switch (request.view) {
    case 'home': {
      const missingRoles = [...TEAM_ROLES.filter((role) => role !== 'buyer' && team[role].length === 0).map((role) => ROLE_LABELS[role]), ...(team.finance.length === 1 ? ['a second payment approver'] : [])];
      return { ok: true, view: 'home', userName: actor.name, roles: TEAM_ROLES.filter((role) => hasRole(actor, team, role)), missingRoles, work: buildWorkList(await loadDeskData(gateway), today), create: createForms(context) };
    }
    case 'record': {
      if (!isVendorObject(request.objectName)) return fail('NOT_FOUND', 'This is not a vendor record');
      const panel = await buildRecordPanel(request.objectName, request.recordId, context);
      return panel === undefined ? fail('NOT_FOUND', 'The record was not found') : { ok: true, view: 'record', panel };
    }
    case 'locate': {
      const names: CrmObjectName[] = ['company', ...VENDOR_OBJECT_NAMES];
      const matches = await Promise.all(names.map((name) => gateway.findRecord(name, request.recordId)));
      const objectName = names[matches.findIndex((record) => record !== undefined)];
      if (objectName === 'company') return { ok: true, view: 'locate', found: await companyAnswer(request.recordId, context) };
      const panel = objectName !== undefined && isVendorObject(objectName) ? await buildRecordPanel(objectName, request.recordId, context) : undefined;
      return panel === undefined ? fail('NOT_FOUND', 'This is not a vendor record') : { ok: true, view: 'locate', found: { ok: true, view: 'record', panel } };
    }
    case 'company':
      return companyAnswer(request.companyId, context);
    case 'pick': {
      const target = PICKABLE.find((name) => name === request.target);
      return target === undefined ? fail('NOT_FOUND', 'Nothing to choose from') : { ok: true, view: 'pick', options: await pickRecords(gateway, target, request.query ?? '', request.chosen ?? {}) };
    }
    case 'suppliers':
      return { ok: true, view: 'suppliers', suppliers: await findSuppliers(request.productId, context) };
    case 'report':
      return { ok: true, view: 'report', report: buildVendorReport(await loadDeskData(gateway), await gateway.listRecords('product', 5000), today) };
    case 'history': {
      const vendor = await gateway.findRecord('vendor', request.vendorId);
      if (vendor === undefined) return fail('NOT_FOUND', `${nameOf(vendor, 'The vendor')} was not found`);
      return { ok: true, view: 'history', file: buildAuditFile(vendor, await gateway.listRecordsWhere('vendorDecision', { vendorId: { eq: vendor.id } }, 5000), today) };
    }
    default:
      return fail('VALIDATION_FAILED', 'Unknown view');
  }
};
