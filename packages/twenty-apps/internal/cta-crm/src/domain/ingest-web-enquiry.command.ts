import { fail, type CommandResult } from './command-result';
import type { CrmGateway } from './crm-gateway.type';
import { ingestEmailEnquiry, type IngestChannelOverrides, type IngestEmailData, type IngestEmailInput } from './ingest-email-enquiry.command';

// data of a crm.lead.captured event from the CTA engine (packages/twenty-cta lead-capture).
export type CapturedLead = {
  channel: 'website' | 'api';
  submissionId: string;
  receivedAt: string;
  contact: { name: string; company: string | null; email: string; phone: string | null; country: string | null };
  enquiry: { product: string | null; quantity: string | null; message: string | null };
  externalId?: string | null;
  attribution: { utmSource: string | null; utmMedium: string | null; utmCampaign: string | null; pageUrl: string | null; referrerUrl: string | null };
  consent: { given: boolean; textVersion: string | null };
};

const isText = (value: unknown): value is string => typeof value === 'string';
const orNull = (value: unknown) => (isText(value) ? value : null);

export const readCapturedLead = (data: unknown): CapturedLead | undefined => {
  const lead = data as Partial<CapturedLead> | undefined;

  if (
    (lead?.channel !== 'website' && lead?.channel !== 'api') ||
    !isText(lead.submissionId) ||
    !isText(lead.contact?.email) ||
    !isText(lead.contact.name)
  ) {
    return undefined;
  }

  return {
    channel: lead.channel,
    submissionId: lead.submissionId,
    receivedAt: isText(lead.receivedAt) ? lead.receivedAt : new Date().toISOString(),
    contact: { name: lead.contact.name, email: lead.contact.email, company: orNull(lead.contact.company), phone: orNull(lead.contact.phone), country: orNull(lead.contact.country) },
    enquiry: { product: orNull(lead.enquiry?.product), quantity: orNull(lead.enquiry?.quantity), message: orNull(lead.enquiry?.message) },
    externalId: orNull(lead.externalId),
    attribution: {
      utmSource: orNull(lead.attribution?.utmSource),
      utmMedium: orNull(lead.attribution?.utmMedium),
      utmCampaign: orNull(lead.attribution?.utmCampaign),
      pageUrl: orNull(lead.attribution?.pageUrl),
      referrerUrl: orNull(lead.attribution?.referrerUrl),
    },
    consent: { given: lead.consent?.given === true, textVersion: orNull(lead.consent?.textVersion) },
  };
};

// The form becomes the text the mail classifier reads, so product match, quantity, excluded
// parties and seller pitches are judged exactly as for an email.
export const capturedLeadToIngest = (lead: CapturedLead): { input: IngestEmailInput; overrides: IngestChannelOverrides } => {
  const label = lead.channel === 'website' ? 'Website enquiry' : 'Partner enquiry';
  const { contact, enquiry, attribution } = lead;
  const lines = [
    `${label} from ${contact.name}${contact.company === null ? '' : ` (${contact.company})`}${contact.country === null ? '' : `, ${contact.country}`}`,
    enquiry.product === null ? undefined : `Product: ${enquiry.product}`,
    enquiry.quantity === null ? undefined : `Quantity: ${enquiry.quantity}`,
    contact.phone === null ? undefined : `Phone: ${contact.phone}`,
    lead.externalId === null || lead.externalId === undefined ? undefined : `Partner reference: ${lead.externalId}`,
    enquiry.message === null ? undefined : `\n${enquiry.message}`,
  ].filter(isText);

  return {
    input: {
      messageId: null,
      receiptId: lead.submissionId,
      fromAddress: contact.email,
      fromName: contact.name,
      subject: `${label}: ${enquiry.product ?? contact.company ?? contact.name}`,
      text: lines.join('\n'),
      sentAt: lead.receivedAt,
    },
    overrides: {
      source: lead.channel === 'website' ? 'WEBSITE' : 'API',
      sourceMessageId: `${lead.channel}:${lead.submissionId}`,
      ...(contact.country === null ? {} : { fallbackDestination: contact.country }),
      fields: {
        utmSource: attribution.utmSource,
        utmMedium: attribution.utmMedium,
        utmCampaign: attribution.utmCampaign,
        pageUrl: attribution.pageUrl,
        referrerUrl: attribution.referrerUrl,
        consentRecord: lead.consent.given ? `Marketing consent given (text ${lead.consent.textVersion ?? 'unversioned'})` : 'No marketing consent',
      },
    },
  };
};

export const ingestWebEnquiry = (gateway: CrmGateway, data: unknown, now: Date = new Date()): Promise<CommandResult<IngestEmailData>> => {
  const lead = readCapturedLead(data);

  if (lead === undefined) {
    return Promise.resolve(fail('VALIDATION_FAILED', 'Expected a crm.lead.captured event with a channel, submission ID, name and email'));
  }
  const { input, overrides } = capturedLeadToIngest(lead);

  return ingestEmailEnquiry(gateway, input, now, overrides);
};
