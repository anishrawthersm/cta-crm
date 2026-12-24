import type { ActionContext, VendorAction, VendorActionRequest } from './vendor-action.types';
import { APPROVAL_ACTIONS } from './approval.actions';
import { POLICY_ACTIONS } from './policy.actions';
import { runVendorAction } from './run-vendor-action';
import { VENDOR_EVIDENCE_ACTIONS, VENDOR_FILE_ACTIONS } from './vendor-file.actions';

export const VENDOR_ACTIONS: readonly VendorAction[] = [...VENDOR_FILE_ACTIONS, ...VENDOR_EVIDENCE_ACTIONS, ...APPROVAL_ACTIONS, ...POLICY_ACTIONS];

export const executeVendorAction = (request: VendorActionRequest, context: ActionContext) => runVendorAction(VENDOR_ACTIONS, request, context);
