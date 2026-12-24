import type { CrmGateway, CrmRecord } from 'src/domain/crm-gateway.type';
import type { VendorObjectName } from 'src/vendors/schema/vendor-schema';

const LISTED: readonly VendorObjectName[] = ['vendor', 'vendorApproval', 'vendorEvidence', 'vendorPolicy', 'priceRequest', 'vendorAward', 'purchaseOrder', 'materialLot', 'qualitySpec', 'vendorIssue', 'vendorAgreement', 'payeeChange', 'vendorBill', 'vendorScorecard'];
const MOST_RECORDS = 5000;

export type DeskData = Record<Exclude<VendorObjectName, 'vendorDecision'>, CrmRecord[]>;

export const loadDeskData = async (gateway: CrmGateway): Promise<DeskData> =>
  Object.fromEntries(await Promise.all(LISTED.map(async (objectName) => [objectName, await gateway.listRecords(objectName, MOST_RECORDS)]))) as DeskData;
