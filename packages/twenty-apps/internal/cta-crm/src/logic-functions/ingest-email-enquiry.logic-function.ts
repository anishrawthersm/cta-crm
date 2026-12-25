import { defineLogicFunction } from 'twenty-sdk/define';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { fail } from 'src/domain/command-result';
import { ingestEmailEnquiry } from 'src/domain/ingest-email-enquiry.command';
import { ingestWebEnquiry } from 'src/domain/ingest-web-enquiry.command';
import { GraphqlCrmGateway } from 'src/gateway/graphql-crm-gateway';

import { readCommandInput } from './read-command-input';

type EmailEventEnvelope = {
  type?: string;
  time?: string;
  data?: {
    channel?: string;
    receiptId?: string;
    messageId?: string | null;
    from?: { address: string | null; name: string | null } | null;
    subject?: string;
    text?: string;
    sentAt?: string;
    aiParse?: unknown;
  };
};

// Receives comm.message.received and crm.lead.captured envelopes from the CTA worker (packages/twenty-cta).
const handler = (payload: unknown) => {
  const envelope = readCommandInput<EmailEventEnvelope>(payload);
  const data = envelope?.data;

  if (envelope?.type === 'crm.lead.captured') {
    return ingestWebEnquiry(new GraphqlCrmGateway(), data);
  }

  if (envelope?.type !== 'comm.message.received' || data?.channel !== 'email' || typeof data.receiptId !== 'string') {
    return fail('VALIDATION_FAILED', 'Expected a comm.message.received email or crm.lead.captured event');
  }

  return ingestEmailEnquiry(new GraphqlCrmGateway(), {
    messageId: data.messageId ?? null,
    receiptId: data.receiptId,
    fromAddress: data.from?.address ?? null,
    fromName: data.from?.name ?? null,
    subject: data.subject ?? '',
    text: data.text ?? '',
    sentAt: data.sentAt ?? envelope.time ?? new Date().toISOString(),
    aiParse: data.aiParse,
  });
};

export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.ingestEmailEnquiry,
  name: 'ingest-email-enquiry',
  description: 'Classifies an inbound email, website form or partner API enquiry and records it once (never replies)',
  timeoutSeconds: 30,
  handler,
  httpRouteTriggerSettings: { path: '/enquiries/ingest', httpMethod: 'POST', isAuthRequired: true },
});
