import { fail, type CommandResult } from './command-result';
import { DuplicateRecordError, type CrmGateway, type CrmRecord } from './crm-gateway.type';
import { ESCALATION_CONTACT, findExcludedPartyMatch } from './excluded-parties';
import { normaliseQuantityToKg, parseQuantityUnit } from './quantity';

export type RecordSupplierQuoteInput = {
  // Caller's own stable ID for this quote (e.g. "extract-purchase-agent:2026-12-06:row-14"); makes retries safe.
  sourceReference: string;
  supplierName: string;
  supplierGstin?: string;
  productName: string;
  extractSpec?: string;
  price: number;
  currency: string;
  priceUnit?: string;
  quantity?: number;
  quantityUnit?: string;
  location?: string;
  quotedOn: string;
  agent: string;
};

export type RecordSupplierQuoteData = { outcome: 'created' | 'already_recorded'; supplierQuoteId: string; supplierId: string | null; productId: string | null };

const findOrCreate = async (gateway: CrmGateway, objectName: 'company' | 'product', name: string, data: Record<string, unknown>): Promise<CrmRecord> => {
  const existing = await gateway.findOneBy(objectName, 'name', name);

  if (existing !== undefined) {
    return existing;
  }

  try {
    return await gateway.createRecord(objectName, { name, ...data });
  } catch (error) {
    const raced = error instanceof DuplicateRecordError ? await gateway.findOneBy(objectName, 'name', name) : undefined;
    if (raced === undefined) throw error;
    return raced;
  }
};

// INSTRUCTIONS.md §7 M6: purchase agents write supplier quotes here instead of Google Sheets.
export const recordSupplierQuote = async (gateway: CrmGateway, input: RecordSupplierQuoteInput): Promise<CommandResult<RecordSupplierQuoteData>> => {
  const sourceReference = input.sourceReference?.trim();

  if (!sourceReference || !input.supplierName?.trim() || !input.productName?.trim() || !input.agent?.trim()) {
    return fail('VALIDATION_FAILED', 'sourceReference, supplierName, productName and agent are required');
  }

  const existing = await gateway.findOneBy('supplierQuote', 'sourceReference', sourceReference);

  if (existing !== undefined) {
    return { ok: true, outcome: 'already_recorded', supplierQuoteId: existing.id, supplierId: (existing.supplierId as string) ?? null, productId: (existing.productId as string) ?? null };
  }
  if (findExcludedPartyMatch([input.supplierName, input.productName, input.location]) !== undefined) {
    return fail('ESCALATION_REQUIRED', `Escalate to ${ESCALATION_CONTACT}; nothing was recorded`);
  }

  const unitKg = input.priceUnit === undefined ? 1 : normaliseQuantityToKg(1, parseQuantityUnit(input.priceUnit));
  const pricePerKg = unitKg === undefined ? undefined : input.price / unitKg;

  if (!Number.isFinite(input.price) || input.price <= 0 || pricePerKg === undefined) {
    return fail('VALIDATION_FAILED', 'price must be positive and priceUnit a weight unit (kg, g, MT, quintal, lb)');
  }
  if (!/^[A-Z]{3}$/.test(input.currency ?? '')) {
    return fail('VALIDATION_FAILED', 'currency must be an ISO 4217 code such as INR');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.quotedOn ?? '') || Number.isNaN(Date.parse(input.quotedOn))) {
    return fail('VALIDATION_FAILED', 'quotedOn must be a YYYY-MM-DD date');
  }

  const quantityKg = input.quantity === undefined ? undefined : normaliseQuantityToKg(input.quantity, parseQuantityUnit(input.quantityUnit ?? 'kg'));
  const supplier = await findOrCreate(gateway, 'company', input.supplierName.trim(), {
    partyType: 'SUPPLIER',
    partySource: 'OTHER',
    ...(input.supplierGstin === undefined ? {} : { gstin: input.supplierGstin.trim().toUpperCase() }),
  });
  const product = await findOrCreate(gateway, 'product', input.productName.trim(), input.extractSpec === undefined ? {} : { extractSpec: input.extractSpec });

  try {
    const created = await gateway.createRecord('supplierQuote', {
      name: `${input.supplierName.trim()} – ${input.productName.trim()} – ${input.quotedOn}`,
      sourceReference,
      supplierId: supplier.id,
      productId: product.id,
      pricePerKg: { amountMicros: Math.round(pricePerKg * 1_000_000), currencyCode: input.currency },
      quotedOn: input.quotedOn,
      ...(quantityKg === undefined ? {} : { quantityKg }),
      ...(input.location === undefined ? {} : { location: input.location }),
    });

    return { ok: true, outcome: 'created', supplierQuoteId: created.id, supplierId: supplier.id, productId: product.id };
  } catch (error) {
    if (!(error instanceof DuplicateRecordError)) throw error;
    const raced = await gateway.findOneBy('supplierQuote', 'sourceReference', sourceReference);
    return raced === undefined
      ? fail('VALIDATION_FAILED', 'Supplier quote could not be stored')
      : { ok: true, outcome: 'already_recorded', supplierQuoteId: raced.id, supplierId: supplier.id, productId: product.id };
  }
};
