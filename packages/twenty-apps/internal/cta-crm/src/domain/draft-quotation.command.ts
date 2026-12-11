import { fail, type CommandResult } from './command-result';
import type { CrmGateway, CrmRecord } from './crm-gateway.type';
import { ESCALATION_CONTACT, findExcludedPartyMatch } from './excluded-parties';

export const DEFAULT_MARGIN_PERCENT = 15;
export const DEFAULT_VALIDITY_DAYS = 15;
export const SUPPLIER_QUOTE_WINDOW_DAYS = 120;
const DAY_MS = 24 * 60 * 60 * 1000;

export type DraftQuotationInput = {
  enquiryId: string;
  actor: string;
  marginPercent?: number;
  currency?: string;
  fxRatesToInr?: Record<string, number>;
  incoterm?: string;
  paymentTerms?: string;
  validityDays?: number;
};

export type DraftQuotationData = { quotationId: string; pricePerKg: { amountMicros: number; currencyCode: string }; basis: string };

type Price = { amountMicros?: number | string | null; currencyCode?: string | null } | null | undefined;

const median = (values: number[]) => {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);

  return sorted.length % 2 === 1 ? (sorted[middle] as number) : ((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2;
};

const supplierPricesInr = (quotes: CrmRecord[], now: Date) => {
  const priced = quotes
    .map((quote) => ({ price: quote.pricePerKg as Price, quotedOn: typeof quote.quotedOn === 'string' ? quote.quotedOn : undefined }))
    .filter((quote) => quote.price?.currencyCode === 'INR' && Number(quote.price.amountMicros) > 0);
  const recent = priced.filter((quote) => quote.quotedOn !== undefined && now.getTime() - new Date(quote.quotedOn).getTime() <= SUPPLIER_QUOTE_WINDOW_DAYS * DAY_MS);
  const used = recent.length > 0 ? recent : priced.sort((left, right) => (right.quotedOn ?? '').localeCompare(left.quotedOn ?? '')).slice(0, 3);

  return { pricesInr: used.map((quote) => Number(quote.price?.amountMicros) / 1_000_000), stale: recent.length === 0 && used.length > 0 };
};

// INSTRUCTIONS.md §6: draft from the product and recent supplier quotes, always as DRAFT for a
// human to check and send. Pricing is deterministic; the basis is written onto the draft.
export const draftQuotation = async (
  gateway: CrmGateway,
  input: DraftQuotationInput,
  now: Date = new Date(),
): Promise<CommandResult<DraftQuotationData>> => {
  const enquiry = await gateway.findRecord('enquiry', input.enquiryId);

  if (enquiry === undefined) {
    return fail('NOT_FOUND', `Enquiry ${input.enquiryId} not found`);
  }

  const buyer = typeof enquiry.buyerId === 'string' ? await gateway.findRecord('company', enquiry.buyerId) : undefined;

  if (findExcludedPartyMatch([String(enquiry.name ?? ''), String(buyer?.name ?? '')]) !== undefined || enquiry.classification === 'ESCALATE') {
    return fail('ESCALATION_REQUIRED', `This enquiry must go to ${ESCALATION_CONTACT}; no quotation drafted`);
  }
  if (typeof enquiry.productId !== 'string') {
    return fail('VALIDATION_FAILED', 'Link the enquiry to a product before drafting a quotation');
  }

  const product = await gateway.findRecord('product', enquiry.productId);
  const { pricesInr, stale } = supplierPricesInr(await gateway.listRecordsWhere('supplierQuote', { productId: { eq: enquiry.productId } }, 200), now);

  if (pricesInr.length === 0) {
    return fail('VALIDATION_FAILED', 'No INR supplier quotes for this product; record one before drafting');
  }

  const currency = input.currency ?? 'INR';
  const rate = currency === 'INR' ? 1 : input.fxRatesToInr?.[currency];

  if (rate === undefined || rate <= 0) {
    return fail('VALIDATION_FAILED', `Give an FX rate to INR for ${currency}`);
  }

  const marginPercent = input.marginPercent ?? DEFAULT_MARGIN_PERCENT;
  const costInr = median(pricesInr);
  const priceInCurrency = (costInr * (1 + marginPercent / 100)) / rate;
  // Rounded to two decimals of the quoting currency.
  const pricePerKg = { amountMicros: Math.round(priceInCurrency * 100) * 10_000, currencyCode: currency };
  const basis = [
    `median of ${pricesInr.length} supplier quote(s) ₹${costInr.toFixed(2)}/kg${stale ? ' (all older than ' + SUPPLIER_QUOTE_WINDOW_DAYS + ' days)' : ''}`,
    `margin ${marginPercent}%`,
    ...(currency === 'INR' ? [] : [`1 ${currency} = ₹${rate}`]),
    `drafted by ${input.actor} on ${now.toISOString().slice(0, 10)}; check before sending`,
  ].join('; ');
  const validUntil = new Date(now.getTime() + (input.validityDays ?? DEFAULT_VALIDITY_DAYS) * DAY_MS).toISOString().slice(0, 10);
  const quotation = await gateway.createRecord('quotation', {
    name: `Q-${now.toISOString().slice(0, 10).replace(/-/g, '')}-${input.enquiryId.slice(0, 6)}`,
    status: 'DRAFT',
    enquiryId: enquiry.id,
    productId: enquiry.productId,
    pricePerKg,
    quantityKg: enquiry.quantityKg ?? null,
    moqKg: product?.standardMoqKg ?? null,
    incoterm: input.incoterm ?? null,
    incotermPlace: enquiry.destination ?? null,
    paymentTerms: input.paymentTerms ?? null,
    validUntil,
    draftBasis: basis,
  });

  return { ok: true, quotationId: quotation.id, pricePerKg, basis };
};
