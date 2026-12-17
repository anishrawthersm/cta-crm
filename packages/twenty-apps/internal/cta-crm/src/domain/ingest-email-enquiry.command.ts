import { fail, type CommandResult } from './command-result';
import { DuplicateRecordError, type CrmGateway } from './crm-gateway.type';
import { applyAiParse } from './apply-ai-parse';
import { classifyEnquiryEmail, type CatalogueProduct, type EnquiryClassification } from './enquiry-classifier';
import { ESCALATION_CONTACT } from './excluded-parties';

export type IngestEmailInput = {
  messageId: string | null;
  receiptId: string;
  fromAddress: string | null;
  fromName: string | null;
  subject: string;
  text: string;
  sentAt: string;
  // data.aiParse from the CTA worker's AI gateway, when present.
  aiParse?: unknown;
};

// Set by enquiries that arrive outside mail (website form, partner API); see ingest-web-enquiry.
export type IngestChannelOverrides = {
  source: 'WEBSITE' | 'API';
  sourceMessageId: string;
  fallbackDestination?: string;
  fields: Record<string, unknown>;
};

export type IngestEmailData = {
  outcome: 'created' | 'already_ingested' | 'ignored' | 'escalated';
  classification: EnquiryClassification;
  enquiryId: string | null;
  status: string | null;
};

// IndiaMART resends and website forms that fire twice land within this window.
export const DUPLICATE_WINDOW_DAYS = 7;
const MAX_EXCERPT_LENGTH = 2000;

const dedupeKeyFor = (sender: string | null, product: string | undefined, quantityKg: number | undefined) =>
  [sender ?? 'unknown-sender', product ?? 'unknown-product', quantityKg ?? 'no-quantity'].join('|');

export const ingestEmailEnquiry = async (
  gateway: CrmGateway,
  input: IngestEmailInput,
  now: Date = new Date(),
  channel?: IngestChannelOverrides,
): Promise<CommandResult<IngestEmailData>> => {
  const sourceMessageId = channel?.sourceMessageId ?? input.messageId ?? `receipt:${input.receiptId}`;
  const existing = await gateway.findOneBy('enquiry', 'sourceMessageId', sourceMessageId);

  if (existing !== undefined) {
    return {
      ok: true,
      outcome: 'already_ingested',
      classification: (existing.classification as EnquiryClassification) ?? 'ENQUIRY',
      enquiryId: existing.id,
      status: String(existing.status ?? ''),
    };
  }

  const catalogue = (await gateway.listRecords('product', 500)) as unknown as CatalogueProduct[];
  const sender = input.fromAddress?.toLowerCase() ?? null;
  const result = applyAiParse(
    classifyEnquiryEmail({ fromAddress: sender, fromName: input.fromName, subject: input.subject, text: input.text }, catalogue),
    input.aiParse,
  );

  if (result.classification === 'NOISE') {
    return { ok: true, outcome: 'ignored', classification: 'NOISE', enquiryId: null, status: null };
  }

  // Excluded party: record only that an escalation exists, never its content (INSTRUCTIONS.md §4, §6).
  const data: Record<string, unknown> = result.excludedParty
    ? {
        name: 'Escalation required – see the original email',
        status: 'NEW',
        classification: 'ESCALATE',
        receivedAt: input.sentAt,
        sourceMessageId,
        classificationReason: `Excluded party mentioned; escalate to ${ESCALATION_CONTACT}, do not reply`,
      }
    : {
        name: (input.subject.trim() || `Enquiry from ${sender ?? 'unknown sender'}`).slice(0, 200),
        status: 'NEW',
        classification: result.classification,
        source: channel?.source ?? result.source,
        receivedAt: input.sentAt,
        sourceMessageId,
        senderEmail: sender,
        bodyExcerpt: input.text.slice(0, MAX_EXCERPT_LENGTH),
        classificationReason: result.reasons.join('; '),
        dedupeKey: dedupeKeyFor(sender, result.productId ?? result.productKeyword, result.quantityKg),
        ...(result.quantity === undefined ? {} : { quantity: result.quantity, quantityUnit: result.quantityUnit, quantityKg: result.quantityKg }),
        ...(result.quantity === undefined && result.classification === 'QTY_UNSTATED' ? { quantityUnit: 'UNSTATED' } : {}),
        ...(result.productId === undefined ? {} : { productId: result.productId }),
        ...(result.productSpec === undefined ? {} : { productSpec: result.productSpec }),
        ...(result.destination === undefined ? {} : { destination: result.destination }),
        ...(result.destination === undefined && channel?.fallbackDestination !== undefined ? { destination: channel.fallbackDestination } : {}),
        ...channel?.fields,
      };

  if (!result.excludedParty) {
    const previous = await gateway.findOneBy('enquiry', 'dedupeKey', String(data.dedupeKey));
    const previousCreatedAt = previous?.createdAt === undefined ? undefined : new Date(String(previous.createdAt));
    const windowStart = now.getTime() - DUPLICATE_WINDOW_DAYS * 24 * 60 * 60 * 1000;

    if (previous !== undefined && previousCreatedAt !== undefined && previousCreatedAt.getTime() >= windowStart) {
      data.status = 'DUPLICATE';
      data.classificationReason = `${String(data.classificationReason)}; same buyer, product and quantity as enquiry ${previous.id}`;
    }

    const contact = sender === null ? undefined : await gateway.findOneBy('person', 'emails.primaryEmail', sender);
    if (contact !== undefined) {
      data.contactId = contact.id;
      if (typeof contact.companyId === 'string') {
        data.buyerId = contact.companyId;
      }
    }
  }

  try {
    const created = await gateway.createRecord('enquiry', data);

    return {
      ok: true,
      outcome: result.excludedParty ? 'escalated' : 'created',
      classification: result.classification,
      enquiryId: created.id,
      status: String(data.status),
    };
  } catch (error) {
    if (!(error instanceof DuplicateRecordError)) {
      throw error;
    }
    const raced = await gateway.findOneBy('enquiry', 'sourceMessageId', sourceMessageId);

    return raced === undefined
      ? fail('VALIDATION_FAILED', 'Enquiry could not be stored')
      : { ok: true, outcome: 'already_ingested', classification: result.classification, enquiryId: raced.id, status: String(raced.status ?? '') };
  }
};
