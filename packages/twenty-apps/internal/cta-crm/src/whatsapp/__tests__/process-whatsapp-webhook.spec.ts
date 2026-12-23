import type { IngestMessage } from 'twenty-sdk/logic-function';
import { describe, expect, it } from 'vitest';

import { isServiceWindowOpen, readConversationState } from '../conversation-state';
import { GraphApiError } from '../graph-api.client';
import { processWhatsappWebhook } from '../process-whatsapp-webhook';
import type { WebhookMessage, WebhookPayload, WebhookValue } from '../webhook-payload';

const PHONE_NUMBER_ID = '1055';
const RECEIVED_AT = new Date('2026-12-23T10:00:00Z');

const payloadOf = (value: WebhookValue): WebhookPayload => ({
  entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: PHONE_NUMBER_ID }, ...value } }] }],
});
const message = (content: Partial<WebhookMessage>): WebhookMessage => ({
  id: 'wamid.1',
  from: '919800000001',
  timestamp: String(RECEIVED_AT.getTime() / 1000),
  type: 'text',
  ...content,
});
const CONTACTS = [{ wa_id: '919800000001', profile: { name: 'Asha Buyer' } }];

const createWorld = (downloadError?: Error) => {
  const values = new Map<string, unknown>();
  const world = {
    messages: new Map<string, IngestMessage>(),
    tasks: [] as { title: string; body: string }[],
    people: [] as string[],
    downloads: 0,
  };
  const ports = {
    phoneNumberId: PHONE_NUMBER_ID,
    businessHandle: '+914800000000',
    store: {
      get: async <TValue>(key: string) => (values.get(key) as TValue | undefined) ?? null,
      set: async (key: string, value: unknown) => values.set(key, value),
    },
    people: {
      findOrCreateByPhone: async (digits: string) => {
        if (!world.people.includes(digits)) world.people.push(digits);
        return `person-${digits}`;
      },
      findWhatsappPhone: async () => undefined,
      createTask: async (title: string, body: string) => void world.tasks.push({ title, body }),
    },
    graphApi: {
      downloadMedia: async () => {
        world.downloads += 1;
        if (downloadError) throw downloadError;
        return new Uint8Array([1]);
      },
    },
    ingest: async (incoming: IngestMessage) => {
      world.messages.set(incoming.externalId, { ...world.messages.get(incoming.externalId), ...incoming });
      const hasAttachments = world.messages.get(incoming.externalId)?.attachments !== undefined;
      return { externalId: incoming.externalId, messageId: 'message', messageThreadId: 'thread', hasAttachments };
    },
    upload: async (filename: string) => ({ fileId: 'file', label: filename }),
  };
  return { world, ports };
};

describe('processWhatsappWebhook', () => {
  it('saves a customer message on the person and opens the reply window', async () => {
    const { world, ports } = createWorld();
    await processWhatsappWebhook(ports, payloadOf({ contacts: CONTACTS, messages: [message({ text: { body: 'Price of Bacopa?' } })] }));

    expect(world.messages.get('wamid.1')).toMatchObject({
      threadExternalId: '919800000001',
      text: 'Price of Bacopa?',
      receivedAt: RECEIVED_AT,
      participants: [
        { role: 'FROM', handle: '+919800000001', displayName: 'Asha Buyer', personId: 'person-919800000001' },
        { role: 'TO', handle: '+914800000000' },
      ],
    });
    expect(isServiceWindowOpen(await readConversationState(ports.store, '919800000001'), new Date('2026-12-24T09:00:00Z'))).toBe(true);
    expect(isServiceWindowOpen(await readConversationState(ports.store, '919800000001'), new Date('2026-12-24T10:00:00Z'))).toBe(false);
  });

  it('saves a message sent from the phone app as ours, without opening the window', async () => {
    const { world, ports } = createWorld();
    await processWhatsappWebhook(ports, payloadOf({ message_echoes: [message({ from: '914800000000', to: '919800000001', text: { body: 'Sent from phone' } })] }));

    expect(world.messages.get('wamid.1')?.participants[0]).toEqual({ role: 'FROM', handle: '+914800000000' });
    expect(await readConversationState(ports.store, '919800000001')).toEqual({});
  });

  it('stores a file once, even when Meta repeats the message', async () => {
    const { world, ports } = createWorld();
    const payload = payloadOf({ messages: [message({ type: 'document', document: { id: 'm1', mime_type: 'application/pdf', filename: 'spec.pdf', caption: 'Our spec' } })] });
    await processWhatsappWebhook(ports, payload);
    await processWhatsappWebhook(ports, payload);

    expect(world.messages.get('wamid.1')).toMatchObject({ text: 'Our spec', attachments: [{ label: 'spec.pdf' }] });
    expect(world.downloads).toBe(1);
  });

  it('keeps the message and raises a task when its file cannot be copied', async () => {
    const { world, ports } = createWorld(new GraphApiError(100, 400, 'expired'));
    await processWhatsappWebhook(ports, payloadOf({ messages: [message({ type: 'image', image: { id: 'm1', mime_type: 'image/jpeg' } })] }));
    expect(world.messages.has('wamid.1')).toBe(true);
    expect(world.tasks).toHaveLength(1);
  });

  it('asks to be retried on a temporary error, after saving the other messages', async () => {
    const { world, ports } = createWorld(new GraphApiError(undefined, 503, 'busy'));
    await expect(
      processWhatsappWebhook(ports, payloadOf({ messages: [message({ type: 'image', image: { id: 'm1' } }), message({ id: 'wamid.2', text: { body: 'second' } })] })),
    ).rejects.toThrow('busy');
    expect(world.messages.has('wamid.2')).toBe(true);
  });

  it('keeps a customer in one thread after WhatsApp hides their number', async () => {
    const { world, ports } = createWorld();
    await processWhatsappWebhook(ports, payloadOf({ messages: [message({ from_user_id: 'IN.77', text: { body: 'one' } })] }));
    await processWhatsappWebhook(ports, payloadOf({ messages: [message({ id: 'wamid.2', from: undefined, from_user_id: 'IN.77', text: { body: 'two' } })] }));
    await processWhatsappWebhook(ports, payloadOf({ messages: [message({ id: 'wamid.3', from: undefined, from_user_id: 'IN.88', text: { body: 'three' } })] }));

    expect(world.messages.get('wamid.2')?.threadExternalId).toBe('919800000001');
    expect(world.messages.get('wamid.3')?.threadExternalId).toBe('IN.88');
    expect(world.people).toEqual(['919800000001']);
  });

  it('remembers STOP until START, whatever order messages arrive in', async () => {
    const { ports } = createWorld();
    const at = (seconds: number, id: string, body: string) => message({ id, timestamp: String(RECEIVED_AT.getTime() / 1000 + seconds), text: { body } });
    const hasOptedOut = async () => (await readConversationState(ports.store, '919800000001')).hasOptedOut;

    await processWhatsappWebhook(ports, payloadOf({ messages: [at(10, 'b', ' Stop ')] }));
    await processWhatsappWebhook(ports, payloadOf({ messages: [at(5, 'a', 'start')] }));
    expect(await hasOptedOut()).toBe(true);
    await processWhatsappWebhook(ports, payloadOf({ messages: [at(20, 'c', 'START')] }));
    expect(await hasOptedOut()).toBe(false);
  });

  it('keeps an excluded party out, without copying what was written', async () => {
    const { world, ports } = createWorld();
    await processWhatsappWebhook(ports, payloadOf({ contacts: CONTACTS, messages: [message({ text: { body: 'About the S A Rawther claim' } })] }));

    expect(world.messages.size).toBe(0);
    expect(world.people).toEqual([]);
    expect(world.tasks).toHaveLength(1);
    expect(JSON.stringify(world.tasks)).not.toContain('claim');
  });

  it('raises one task for a message that was not delivered', async () => {
    const { world, ports } = createWorld();
    const payload = payloadOf({ statuses: [{ id: 'wamid.9', status: 'failed', recipient_id: '919800000001', errors: [{ code: 131047 }] }, { id: 'wamid.8', status: 'delivered' }] });
    await processWhatsappWebhook(ports, payload);
    await processWhatsappWebhook(ports, payload);
    expect(world.tasks).toEqual([{ title: 'WhatsApp message to +919800000001 was not delivered', body: expect.stringContaining('24 hours') }]);
  });

  it('ignores another business number', async () => {
    const { world, ports } = createWorld();
    await processWhatsappWebhook(ports, payloadOf({ metadata: { phone_number_id: 'other' }, messages: [message({})] }));
    expect(world.messages.size).toBe(0);
  });
});
