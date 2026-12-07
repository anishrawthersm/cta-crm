import { fail, type CommandResult } from './command-result';
import { DuplicateRecordError, type CrmGateway, type CrmRecord } from './crm-gateway.type';
import { ESCALATION_CONTACT, findExcludedPartyMatch } from './excluded-parties';

export type RequestOrderData = { outcome: 'created' | 'already_requested'; orderRequestId: string; requestKey: string };

export const ORDER_PAYLOAD_SCHEMA_VERSION = 'order-request-v1';

const existingResult = (record: CrmRecord, requestKey: string): CommandResult<RequestOrderData> => ({
  ok: true,
  outcome: 'already_requested',
  orderRequestId: record.id,
  requestKey,
});

// Spec §2.2: an approved (won) quote becomes an idempotent order request carrying stable quote
// and line IDs. Built only from the frozen accepted terms, so later edits cannot leak in.
export const requestOrder = async (
  gateway: CrmGateway,
  input: { quotationId: string; actor: string },
  now: Date = new Date(),
): Promise<CommandResult<RequestOrderData>> => {
  const quotation = await gateway.findRecord('quotation', input.quotationId);

  if (quotation === undefined) {
    return fail('NOT_FOUND', `Quotation ${input.quotationId} not found`);
  }
  if (quotation.status !== 'WON' || quotation.acceptedTerms === null || quotation.acceptedTerms === undefined || typeof quotation.acceptedTermsHash !== 'string') {
    return fail('TRANSITION_NOT_ALLOWED', 'Only a won quotation with frozen accepted terms can become an order request');
  }

  const terms = quotation.acceptedTerms as Record<string, unknown>;
  const requestKey = `quotation:${quotation.id}:rev:${String(terms.revision ?? quotation.revision ?? 1)}`;
  const existing = await gateway.findOneBy('orderRequest', 'requestKey', requestKey);

  if (existing !== undefined) {
    return existingResult(existing, requestKey);
  }

  const enquiry = typeof quotation.enquiryId === 'string' ? await gateway.findRecord('enquiry', quotation.enquiryId) : undefined;
  const buyer = typeof enquiry?.buyerId === 'string' ? await gateway.findRecord('company', enquiry.buyerId) : undefined;

  if (findExcludedPartyMatch([String(buyer?.name ?? ''), String(quotation.name ?? '')]) !== undefined) {
    return fail('ESCALATION_REQUIRED', `Escalate to ${ESCALATION_CONTACT}; no order request created`);
  }

  const payload = {
    schemaVersion: ORDER_PAYLOAD_SCHEMA_VERSION,
    requestKey,
    quotation: { id: quotation.id, name: quotation.name ?? null, revision: terms.revision ?? null, acceptedTermsHash: quotation.acceptedTermsHash },
    buyer: buyer === undefined ? null : { id: buyer.id, name: buyer.name ?? null, gstin: buyer.gstin ?? null },
    lines: [
      {
        lineId: `${quotation.id}:1`,
        productId: typeof quotation.productId === 'string' ? quotation.productId : (enquiry?.productId ?? null),
        quantityKg: terms.quantityKg ?? null,
        pricePerKg: terms.pricePerKg ?? null,
      },
    ],
    terms: { incoterm: terms.incoterm ?? null, incotermPlace: terms.incotermPlace ?? null, paymentTerms: terms.paymentTerms ?? null, leadTimeDays: terms.leadTimeDays ?? null },
    requestedBy: input.actor,
  };

  try {
    const created = await gateway.createRecord('orderRequest', {
      name: `Order for ${String(quotation.name ?? quotation.id)}`,
      requestKey,
      status: 'PENDING',
      quotationId: quotation.id,
      payload,
      acceptedTermsHash: quotation.acceptedTermsHash,
      requestedAt: now.toISOString(),
    });

    return { ok: true, outcome: 'created', orderRequestId: created.id, requestKey };
  } catch (error) {
    if (!(error instanceof DuplicateRecordError)) throw error;
    const raced = await gateway.findOneBy('orderRequest', 'requestKey', requestKey);
    return raced === undefined ? fail('VALIDATION_FAILED', 'Order request could not be stored') : existingResult(raced, requestKey);
  }
};
