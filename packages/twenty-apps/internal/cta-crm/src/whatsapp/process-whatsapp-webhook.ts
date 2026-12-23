import type { IngestedMessage, IngestMessage, IngestMessageAttachment } from 'twenty-sdk/logic-function';

import { ESCALATION_CONTACT, findExcludedPartyMatch } from 'src/domain/excluded-parties';

import { recordInboundMessage, resolveCustomer, type KeyValueStore } from './conversation-state';
import { describeMetaError, GraphApiError, type GraphApiClient } from './graph-api.client';
import type { PersonDirectory } from './person-directory';
import { mediaOf, textOf, valuesFor, type WebhookMessage, type WebhookPayload, type WebhookStatus, type WebhookValue } from './webhook-payload';

export type ProcessWebhookPorts = {
  phoneNumberId: string;
  businessHandle: string;
  store: KeyValueStore;
  people: PersonDirectory;
  graphApi: Pick<GraphApiClient, 'downloadMedia'>;
  ingest(message: IngestMessage): Promise<IngestedMessage>;
  upload(filename: string, content: Uint8Array): Promise<IngestMessageAttachment>;
};

export type ProcessWebhookResult = { saved: number; failedDeliveries: number; keptOut: number };

const createTaskOnce = async ({ store, people }: ProcessWebhookPorts, reason: string, messageId: string, title: string, body: string) => {
  const key = `whatsapp:task:${reason}:${messageId}`;
  if ((await store.get<boolean>(key)) === true) return;
  await people.createTask(title, body);
  await store.set(key, true);
};

const attachMedia = async (ports: ProcessWebhookPorts, message: WebhookMessage, ingestable: IngestMessage) => {
  const media = mediaOf(message);
  if (media === undefined) return;

  try {
    const attachment = await ports.upload(media.filename, await ports.graphApi.downloadMedia(media.id));
    await ports.ingest({ ...ingestable, attachments: [attachment] });
  } catch (error) {
    if (!(error instanceof GraphApiError) || error.isTemporary) throw error;
    await createTaskOnce(
      ports,
      'missing-file',
      message.id,
      `Open a WhatsApp file from ${ingestable.participants[0]?.displayName ?? ingestable.threadExternalId} on the phone`,
      `The message is in the CRM, but its file "${media.filename}" could not be copied: ${error.message}`,
    );
  }
};

const saveMessage = async (ports: ProcessWebhookPorts, value: WebhookValue, message: WebhookMessage, isFromBusiness: boolean): Promise<'saved' | 'keptOut'> => {
  const phone = isFromBusiness ? message.to : message.from;
  const userId = isFromBusiness ? message.to_user_id : message.from_user_id;
  const customer = await resolveCustomer(ports.store, { phone, userId });
  if (customer === undefined) throw new Error(`WhatsApp message ${message.id} names no customer`);

  const contact = value.contacts?.find(({ wa_id, user_id }) => (phone !== undefined && wa_id === phone) || (userId !== undefined && user_id === userId));
  const displayName = contact?.profile?.name;
  const text = textOf(message);
  const receivedAt = new Date(Number(message.timestamp) * 1000);

  if (findExcludedPartyMatch([displayName, text, mediaOf(message)?.filename]) !== undefined) {
    await createTaskOnce(
      ports,
      'excluded',
      message.id,
      'A WhatsApp message was kept out of the CRM',
      `A message of ${receivedAt.toISOString()} with ${customer.handle} names a party this CRM must not hold. It is for ${ESCALATION_CONTACT} to handle outside the CRM.`,
    );
    return 'keptOut';
  }

  // First, so a reply is possible even if saving the message has to be retried.
  if (!isFromBusiness) await recordInboundMessage(ports.store, customer.threadExternalId, { id: message.id, receivedAt, text });

  const customerParticipant = {
    handle: customer.handle,
    ...(displayName === undefined ? {} : { displayName }),
    ...(customer.phoneDigits === undefined ? {} : { personId: await ports.people.findOrCreateByPhone(customer.phoneDigits, displayName) }),
  };
  const businessParticipant = { handle: ports.businessHandle };
  const ingestable: IngestMessage = {
    externalId: message.id,
    threadExternalId: customer.threadExternalId,
    text,
    receivedAt,
    participants: isFromBusiness
      ? [{ role: 'FROM', ...businessParticipant }, { role: 'TO', ...customerParticipant }]
      : [{ role: 'FROM', ...customerParticipant }, { role: 'TO', ...businessParticipant }],
  };

  const { hasAttachments } = await ports.ingest(ingestable);
  if (!hasAttachments) await attachMedia(ports, message, ingestable);
  return 'saved';
};

const reportFailedDelivery = async (ports: ProcessWebhookPorts, status: WebhookStatus) => {
  const customer = await resolveCustomer(ports.store, { phone: status.recipient_id, userId: status.recipient_user_id });
  const [error] = status.errors ?? [];
  await createTaskOnce(
    ports,
    'not-delivered',
    status.id,
    `WhatsApp message to ${customer?.handle ?? 'a customer'} was not delivered`,
    describeMetaError(error?.code, error?.error_data?.details ?? error?.message ?? error?.title),
  );
};

// Every step can safely run twice, so one failing message is retried without losing the others.
export const processWhatsappWebhook = async (ports: ProcessWebhookPorts, payload: WebhookPayload): Promise<ProcessWebhookResult> => {
  const result: ProcessWebhookResult = { saved: 0, failedDeliveries: 0, keptOut: 0 };
  const errors: unknown[] = [];
  const attempt = async (work: () => Promise<void>) => {
    try {
      await work();
    } catch (error) {
      errors.push(error);
    }
  };

  for (const value of valuesFor(payload, ports.phoneNumberId)) {
    for (const message of value.messages ?? []) await attempt(async () => void (result[await saveMessage(ports, value, message, false)] += 1));
    for (const message of value.message_echoes ?? []) await attempt(async () => void (result[await saveMessage(ports, value, message, true)] += 1));
    for (const status of value.statuses ?? []) {
      if (status.status !== 'failed') continue;
      await attempt(async () => {
        await reportFailedDelivery(ports, status);
        result.failedDeliveries += 1;
      });
    }
  }

  if (errors.length > 0) throw new AggregateError(errors, errors.map((error) => (error instanceof Error ? error.message : String(error))).join('; '));
  return result;
};
