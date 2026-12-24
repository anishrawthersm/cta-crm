import type { CrmGateway, CrmObjectName, CrmRecord } from 'src/domain/crm-gateway.type';
import { indiaDate } from 'src/domain/product-documents';
import type { ActionContext } from 'src/vendors/actions/vendor-action.types';
import { loadApprovalFacts, purchaseRefusals } from 'src/vendors/domain/evaluate-approval';
import { dateOf, labelOf, nameOf, numberOf, round, textOf } from 'src/vendors/domain/record-values';
import { vendorObjectFields, type VendorObjectName } from 'src/vendors/schema/vendor-schema';

export type PickOption = { id: string; label: string; hint: string };

const MOST_OPTIONS = 20;
// Records that only make sense for the one already chosen in the same form.
const NARROWED_BY: Partial<Record<CrmObjectName, readonly string[]>> = {
  supplierQuote: ['priceRequestId', 'vendorId'],
  vendorApproval: ['vendorId'],
  vendorAward: ['priceRequestId', 'vendorId'],
  vendorAgreement: ['vendorId'],
  materialLot: ['vendorId', 'purchaseOrderId'],
  purchaseOrder: ['vendorId'],
};
const USABLE: Partial<Record<CrmObjectName, (record: CrmRecord) => boolean>> = {
  supplierQuote: (record) => record.bidStatus === 'CURRENT',
  vendorApproval: (record) => record.status === 'ACTIVE',
  vendorAward: (record) => record.status === 'APPROVED',
  vendorAgreement: (record) => record.status === 'EXECUTED',
  priceRequest: (record) => record.status === 'CLOSED',
};

const statusHint = (objectName: CrmObjectName, record: CrmRecord) => {
  if (record.status === undefined || record.status === null) return textOf(record.partyType)?.toLowerCase() ?? '';
  const options = vendorObjectFields(objectName as VendorObjectName).find((spec) => spec.name === 'status')?.options ?? [];
  return labelOf(options, record.status);
};

export const pickRecords = async (gateway: CrmGateway, target: CrmObjectName, query: string, chosen: Record<string, string>): Promise<PickOption[]> => {
  const narrowing = NARROWED_BY[target]?.find((field) => textOf(chosen[field]) !== undefined);
  const found =
    narrowing !== undefined
      ? (await gateway.listRecordsWhere(target, { [narrowing]: { eq: chosen[narrowing] } }, 200)).filter((record) => nameOf(record, '').toLowerCase().includes(query.trim().toLowerCase()))
      : query.trim() === ''
        ? await gateway.listRecords(target, 100)
        : await gateway.searchRecords(target, 'name', query.trim(), 50);
  return found.filter(USABLE[target] ?? (() => true)).slice(0, MOST_OPTIONS).map((record) => ({ id: record.id, label: nameOf(record), hint: statusHint(target, record) }));
};

export type SupplierMatch = { vendorId: string; vendorName: string; isUsable: boolean; reasons: string[]; approval: string | null; lastPricePerKgInr: number | null; lastQuotedOn: string | null; score: number | null; capacityKgPerMonth: number | null };

// Every vendor known for a product, the usable ones first and the others with the reason why not.
export const findSuppliers = async (productId: string, context: ActionContext): Promise<SupplierMatch[]> => {
  const { gateway, now } = context;
  const today = indiaDate(now);
  const [approvals, quotes] = await Promise.all([gateway.listRecordsWhere('vendorApproval', { productId: { eq: productId } }, 500), gateway.listRecordsWhere('supplierQuote', { productId: { eq: productId } }, 500)]);
  const vendorIds = [...new Set([...approvals, ...quotes].flatMap((record) => textOf(record.vendorId) ?? []))];
  const vendors = await gateway.findRecords('vendor', vendorIds);

  const matches = await Promise.all(
    vendors.map(async (vendor): Promise<SupplierMatch> => {
      const own = approvals.filter((approval) => approval.vendorId === vendor.id && approval.status !== 'CLOSED');
      const checked = [];
      for (const approval of own) {
        const facts = await loadApprovalFacts(gateway, approval, now, { useApprovedPolicy: true });
        if (facts !== undefined) checked.push({ approval, reasons: purchaseRefusals(facts, { vendorId: vendor.id, productId, deliverySite: String(approval.deliverySite), supplierSite: textOf(approval.supplierSite), valueInr: 0 }, today) });
      }
      const best = checked.sort((left, right) => left.reasons.length - right.reasons.length)[0];
      const last = quotes.filter((quote) => quote.vendorId === vendor.id).sort((left, right) => String(dateOf(right.quotedOn) ?? '').localeCompare(String(dateOf(left.quotedOn) ?? '')))[0];
      const price = last?.pricePerKg as { amountMicros?: number | string; currencyCode?: string } | undefined;
      return {
        vendorId: vendor.id,
        vendorName: nameOf(vendor),
        isUsable: best !== undefined && best.reasons.length === 0,
        reasons: best?.reasons ?? ['No approval for this product yet'],
        approval: best === undefined ? null : nameOf(best.approval),
        lastPricePerKgInr: numberOf(last?.landedPerKgInr) ?? (price?.currencyCode === 'INR' ? round(Number(price.amountMicros) / 1_000_000) : null),
        lastQuotedOn: dateOf(last?.quotedOn) ?? null,
        score: numberOf(vendor.score) ?? null,
        capacityKgPerMonth: numberOf(best?.approval.capacityKgPerMonth) ?? null,
      };
    }),
  );
  return matches.sort((left, right) => Number(right.isUsable) - Number(left.isUsable) || (left.lastPricePerKgInr ?? Number.POSITIVE_INFINITY) - (right.lastPricePerKgInr ?? Number.POSITIVE_INFINITY));
};
