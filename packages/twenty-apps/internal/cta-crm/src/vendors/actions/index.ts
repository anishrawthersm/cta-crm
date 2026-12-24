import type { ActionContext, VendorAction, VendorActionRequest } from './vendor-action.types';
import { APPROVAL_ACTIONS } from './approval.actions';
import { POLICY_ACTIONS } from './policy.actions';
import { AGREEMENT_ACTIONS } from './agreement.actions';
import { BILL_ACTIONS } from './bill.actions';
import { PAYEE_ACTIONS } from './payee.actions';
import { SCORECARD_ACTIONS } from './scorecard.actions';
import { PURCHASING_ACTIONS, RECEIVING_ACTIONS } from './purchasing.actions';
import { ISSUE_ACTIONS, QUALITY_ACTIONS } from './quality.actions';
import { runVendorAction } from './run-vendor-action';
import { SOURCING_ACTIONS } from './sourcing.actions';
import { VENDOR_EVIDENCE_ACTIONS, VENDOR_FILE_ACTIONS } from './vendor-file.actions';

export const VENDOR_ACTIONS: readonly VendorAction[] = [...VENDOR_FILE_ACTIONS, ...VENDOR_EVIDENCE_ACTIONS, ...APPROVAL_ACTIONS, ...POLICY_ACTIONS, ...SOURCING_ACTIONS, ...PURCHASING_ACTIONS, ...RECEIVING_ACTIONS, ...QUALITY_ACTIONS, ...ISSUE_ACTIONS, ...BILL_ACTIONS, ...PAYEE_ACTIONS, ...AGREEMENT_ACTIONS, ...SCORECARD_ACTIONS];

export const executeVendorAction = (request: VendorActionRequest, context: ActionContext) => runVendorAction(VENDOR_ACTIONS, request, context);
