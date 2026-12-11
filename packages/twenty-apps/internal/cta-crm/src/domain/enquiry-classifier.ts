import type { QuantityUnit } from './crm-values';
import { findExcludedPartyMatch } from './excluded-parties';
import { extractQuantityFromText } from './quantity';

export type EnquiryClassification = 'ENQUIRY' | 'CM_ENQUIRY' | 'QTY_UNSTATED' | 'PORTAL_BROADCAST' | 'NOISE' | 'ESCALATE';
export type EnquirySource = 'INDIAMART' | 'EXPORTERSINDIA' | 'WEBSITE' | 'EMAIL';

export type ClassifierEmail = { fromAddress: string | null; fromName: string | null; subject: string; text: string };
export type CatalogueProduct = { id: string; name: string; botanical?: string | null };

export type EnquiryClassificationResult = {
  classification: EnquiryClassification;
  source: EnquirySource;
  excludedParty: boolean;
  quantity?: number;
  quantityUnit?: Exclude<QuantityUnit, 'UNSTATED'>;
  quantityKg?: number;
  productId?: string;
  productKeyword?: string;
  productSpec?: string;
  destination?: string;
  // Human-readable reasons, stored on the enquiry so every decision is explainable.
  reasons: string[];
};

export const CTA_INTERNAL_DOMAINS = ['centraltradeagency.com', 'centraltradeagency.co.in'];

const LEGAL_PATTERN =
  /\b(legal notice|lawsuit|court|advocate|attorney|arbitration|cease and desist|show cause notice|police complaint|summons|FSSAI notice|customs seizure|GST notice|tax notice|regulatory action|recall notice)\b/i;
const AUTOMATED_PATTERN =
  /\b(out of office|auto(matic)?[- ]reply|delivery status notification|undeliverable|mail delivery (failed|subsystem)|unsubscribe from this list|newsletter|webinar invitation)\b/i;
const AUTOMATED_SENDER = /^(mailer-daemon|postmaster|no[-_.]?reply[\w.-]*|do[-_.]?not[-_.]?reply[\w.-]*|notifications?)@/i;
// Lab and portal notices about CTA's own samples and purchases (seen in mail@ on 11 Dec 2026).
const OWN_BUSINESS_NOTICE_PATTERN =
  /\b(samples? of the order\b.{0,60}\b(registered|received)|did indiamart complete your requirement)\b/i;
// A buyer asks for something; without this, offer and introduction wording means a seller is pitching CTA.
const BUYER_REQUEST_PATTERN =
  /\b(we are looking for|we're looking for|i am looking for|i'm looking for|looking at suppliers|request(ing)? (a |for )?(quotation|quote|price)|please (quote|send (us )?(your )?(best )?(price|quotation|offer))|kindly (quote|share|send|provide)|need a quote|our requirement|we require|we need|send (us )?your (best )?(price|quotation|offer)|quotation required)\b/i;
const SUPPLIER_PITCH_PATTERN =
  /\b(we (manufacture|supply|export|produce)|we are (a |an )?(leading |reliable |trusted )?(manufacturer|exporter|supplier|trader)s?|introduce (you to )?(our|ourselves|us)|our product (range|list|portfolio)|relevant to your sourcing|reliable manufacturer)\b/i;
const VENDOR_CORRESPONDENCE_PATTERN =
  /\b(please find (attached|enclosed|below) (the |our )?(quotation for repair\w*|invoice|proforma|pending)|pending after adjusting|overdue (amount|invoices?)|outstanding (amount|balance))\b/i;
const PORTAL_BROADCAST_PATTERN = /\b(buy ?-?leads?|bulk requirement alert|new requirement posted|requirement alert|trade alert)\b/i;
const CONTRACT_MANUFACTURING_PATTERN =
  /\b(contract manufactur\w*|third[- ]party manufactur\w*|private label\w*|white label\w*|job[- ]work|toll manufactur\w*|OEM)\b/i;
const ENQUIRY_INTENT_PATTERN =
  /\b(quote|quotation|price|pricing|rate|requirement|require|need|looking for|enquiry|inquiry|interested in|MOQ|CIF|FOB|sample|offer|supply)\b/i;
const SPEC_PATTERN = /\b(\d+(?:\.\d+)?\s?%\s?[a-z][a-z-]+|\d+\s?:\s?1)\b/i;
const INCOTERM_PLACE_PATTERN = /\b(?:CIF|CFR|CNF|FOB|DAP|DDP|CIP|CPT|FCA)\s+([A-Z][A-Za-z]+(?:\s[A-Z][A-Za-z]+)?)/;
const DESTINATION_PATTERN = /\bdestination\s*[:-]\s*([A-Z][A-Za-z]+(?:\s[A-Z][A-Za-z]+)?)/i;

const domainOf = (address: string | null) => address?.split('@')[1]?.toLowerCase() ?? '';

const detectSource = (email: ClassifierEmail): EnquirySource => {
  const domain = domainOf(email.fromAddress);

  if (domain.endsWith('indiamart.com')) {
    return 'INDIAMART';
  }
  if (domain.endsWith('exportersindia.com')) {
    return 'EXPORTERSINDIA';
  }
  if (/\b(website enquiry|website inquiry|contact form|form submission|new submission)\b/i.test(email.subject)) {
    return 'WEBSITE';
  }

  return 'EMAIL';
};

const firstWord = (value: string | null | undefined) => {
  const word = value?.trim().split(/\s+/)[0]?.toLowerCase();

  return word !== undefined && word.length >= 4 ? word : undefined;
};

// Buyers write either the trade name ("curcumin") or the botanical ("curcuma longa"), so both count.
const productKeywords = (product: CatalogueProduct): string[] =>
  [...new Set([firstWord(product.botanical), firstWord(product.name)].filter((word): word is string => word !== undefined))];

const matchProducts = (text: string, catalogue: readonly CatalogueProduct[]) => {
  const lower = text.toLowerCase();
  const keywords = new Map<string, CatalogueProduct[]>();

  for (const product of catalogue) {
    const keyword = productKeywords(product).find((candidate) => new RegExp(`\\b${candidate.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(lower));
    if (keyword !== undefined) {
      keywords.set(keyword, [...(keywords.get(keyword) ?? []), product]);
    }
  }

  return keywords;
};

// Deterministic baseline classifier (INSTRUCTIONS.md §6). The LLM parser in B3 is measured
// against it and falls back to it when the AI gateway is off.
export const classifyEnquiryEmail = (
  email: ClassifierEmail,
  catalogue: readonly CatalogueProduct[] = [],
): EnquiryClassificationResult => {
  const combined = `${email.subject}\n${email.text}`;
  const source = detectSource(email);
  const reasons: string[] = [];

  if (findExcludedPartyMatch([email.subject, email.text, email.fromName, email.fromAddress]) !== undefined) {
    return { classification: 'ESCALATE', source, excludedParty: true, reasons: ['Mentions an excluded party'] };
  }

  const legal = LEGAL_PATTERN.exec(combined);
  if (legal !== null) {
    return { classification: 'ESCALATE', source, excludedParty: false, reasons: [`Legal or regulatory wording: "${legal[0]}"`] };
  }

  if (CTA_INTERNAL_DOMAINS.includes(domainOf(email.fromAddress))) {
    return { classification: 'NOISE', source, excludedParty: false, reasons: ['Sent from a CTA mailbox'] };
  }
  if (AUTOMATED_SENDER.test(email.fromAddress ?? '') || AUTOMATED_PATTERN.test(combined)) {
    return { classification: 'NOISE', source, excludedParty: false, reasons: ['Automated or bulk mail'] };
  }

  const ownNotice = OWN_BUSINESS_NOTICE_PATTERN.exec(combined);
  if (ownNotice !== null) {
    return { classification: 'NOISE', source, excludedParty: false, reasons: [`Notice about CTA's own samples or purchases: "${ownNotice[0]}"`] };
  }

  if (!BUYER_REQUEST_PATTERN.test(combined)) {
    const pitch = SUPPLIER_PITCH_PATTERN.exec(combined) ?? VENDOR_CORRESPONDENCE_PATTERN.exec(combined);
    if (pitch !== null) {
      return { classification: 'NOISE', source, excludedParty: false, reasons: [`A seller or vendor writing to CTA, not a buyer: "${pitch[0]}"`] };
    }
  }

  const quantity = extractQuantityFromText(combined);
  const products = matchProducts(combined, catalogue);
  const [onlyKeyword, onlyMatches] = products.size === 1 ? [...products.entries()][0] ?? [] : [];
  const spec = SPEC_PATTERN.exec(combined)?.[1];
  const destination = INCOTERM_PLACE_PATTERN.exec(combined)?.[1] ?? DESTINATION_PATTERN.exec(combined)?.[1];
  const details = {
    ...(quantity === undefined ? {} : { quantity: quantity.quantity, quantityUnit: quantity.unit, quantityKg: quantity.quantityKg }),
    ...(onlyMatches?.length === 1 ? { productId: onlyMatches[0]?.id } : {}),
    ...(onlyKeyword === undefined ? {} : { productKeyword: onlyKeyword }),
    ...(spec === undefined ? {} : { productSpec: spec }),
    ...(destination === undefined ? {} : { destination }),
  };

  if (products.size > 1) {
    reasons.push(`Several catalogue products mentioned (${[...products.keys()].join(', ')}); none linked`);
  }
  if (quantity !== undefined) {
    reasons.push(`Quantity ${quantity.quantity} ${quantity.unit} = ${quantity.quantityKg} kg`);
  }

  if (PORTAL_BROADCAST_PATTERN.test(email.subject)) {
    return { classification: 'PORTAL_BROADCAST', source, excludedParty: false, ...details, reasons: ['Portal broadcast lead', ...reasons] };
  }

  const contractManufacturing = CONTRACT_MANUFACTURING_PATTERN.exec(combined);
  if (contractManufacturing !== null) {
    return {
      classification: 'CM_ENQUIRY',
      source,
      excludedParty: false,
      ...details,
      reasons: [`Contract manufacturing wording: "${contractManufacturing[0]}"`, ...reasons],
    };
  }

  if (ENQUIRY_INTENT_PATTERN.test(combined) || products.size > 0) {
    return quantity === undefined
      ? { classification: 'QTY_UNSTATED', source, excludedParty: false, ...details, reasons: ['Enquiry without a quantity', ...reasons] }
      : { classification: 'ENQUIRY', source, excludedParty: false, ...details, reasons: ['Enquiry with a quantity', ...reasons] };
  }

  return { classification: 'NOISE', source, excludedParty: false, reasons: ['No enquiry intent found'] };
};
