import { createHmac, randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { APPLICATION_UNIVERSAL_IDENTIFIER, WHATSAPP_IDS } from 'src/constants/universal-identifiers';
import { WHATSAPP_CONNECTION_PROVIDER_NAME } from 'src/whatsapp/whatsapp-settings';

import { startFakeMetaServer } from './fake-meta-server';
import { graphql, metadata, setApplicationVariable } from './twenty-test-client';

const PHONE_NUMBER_ID = String(Date.now());
const APP_SECRET = 'integration-app-secret';
const CUSTOMER_NUMBER = `9${String(Date.now()).slice(-9)}`;
const CUSTOMER = `91${CUSTOMER_NUMBER}`;

type Message = { id: string; text: string; messageThreadId: string; attachments?: unknown };

const findMessages = async (text: string) => {
  const { messages } = await graphql<{ messages: { edges: { node: Message }[] } }>(
    'query ($text: String) { messages(filter: { text: { eq: $text } }) { edges { node { id text messageThreadId } } } }',
    { text },
  );
  return messages.edges.map(({ node }) => node);
};

const waitForMessage = (text: string) =>
  vi.waitFor(
    async () => {
      const [message] = await findMessages(text);
      if (message === undefined) throw new Error(`"${text}" is not in the CRM yet`);
      return message;
    },
    { timeout: 40_000, interval: 1_000 },
  );

const findTasks = async (title: string) => {
  const { tasks } = await graphql<{ tasks: { edges: { node: { id: string; title: string; bodyV2: { markdown: string } } }[] } }>(
    'query ($title: String) { tasks(filter: { title: { ilike: $title } }, orderBy: [{ createdAt: DescNullsLast }]) { edges { node { id title bodyV2 { markdown } } } } }',
    { title },
  );
  return tasks.edges.map(({ node }) => node);
};

describe('WhatsApp', () => {
  let meta: Awaited<ReturnType<typeof startFakeMetaServer>>;
  let webhookUrl: string;
  let messageChannelId: string;

  const deliver = (value: Record<string, unknown>, secret = APP_SECRET) => {
    const body = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: PHONE_NUMBER_ID }, ...value } }] }],
    });
    return fetch(webhookUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${createHmac('sha256', secret).update(body).digest('hex')}` },
      body,
    });
  };
  const inbound = (content: Record<string, unknown>) => ({
    contacts: [{ wa_id: CUSTOMER, profile: { name: 'Testa Whatsapp' } }],
    messages: [{ id: `wamid.in.${randomUUID()}`, from: CUSTOMER, timestamp: String(Math.floor(Date.now() / 1000)), ...content }],
  });
  const send = (messageThreadId: string, text: string) =>
    metadata('mutation ($input: SendAppChannelMessageInput!) { sendAppChannelMessage(input: $input) { messageId } }', {
      input: { messageChannelId, messageThreadId, text, idempotencyKey: randomUUID() },
    });

  beforeAll(async () => {
    meta = await startFakeMetaServer(PHONE_NUMBER_ID);
    for (const [key, value] of [
      ['CTA_WHATSAPP_GRAPH_URL', meta.origin],
      ['CTA_WHATSAPP_PHONE_NUMBER_ID', PHONE_NUMBER_ID],
      ['CTA_WHATSAPP_APP_SECRET', APP_SECRET],
      ['CTA_WHATSAPP_VERIFY_TOKEN', 'integration-verify'],
      ['CTA_WHATSAPP_TEST_RECIPIENTS', `+${CUSTOMER}`],
    ] as const) {
      await setApplicationVariable(key, value);
    }

    const { findOneApplication } = await metadata<{ findOneApplication: { id: string } }>(
      'query ($id: UUID!) { findOneApplication(universalIdentifier: $id) { id } }',
      { id: APPLICATION_UNIVERSAL_IDENTIFIER },
    );
    const { connectApplicationWithApiKey: connectedAccountId } = await metadata<{ connectApplicationWithApiKey: string }>(
      'mutation ($input: ConnectApplicationWithApiKeyInput!) { connectApplicationWithApiKey(input: $input) }',
      { input: { applicationId: findOneApplication.id, providerName: WHATSAPP_CONNECTION_PROVIDER_NAME, apiKey: 'fake-token' } },
    );

    messageChannelId = await vi.waitFor(
      async () => {
        const { myMessageChannels } = await metadata<{ myMessageChannels: { id: string; handle: string }[] }>(
          'query ($id: UUID) { myMessageChannels(connectedAccountId: $id) { id handle } }',
          { id: connectedAccountId },
        );
        expect(myMessageChannels).toEqual([{ id: expect.any(String), handle: '+914800000000' }]);
        return myMessageChannels[0]?.id ?? '';
      },
      { timeout: 60_000, interval: 1_000 },
    );
    webhookUrl = await vi.waitFor(
      async () => {
        const [task] = await findTasks('Finish the WhatsApp setup in Meta');
        const url = task?.bodyV2.markdown.match(/https?:\/\/\S+webhooks\/server\/\S+/)?.[0];
        if (url === undefined) throw new Error('No setup task yet');
        return url;
      },
      { timeout: 30_000, interval: 1_000 },
    );
  });

  afterAll(async () => {
    await meta?.stop();
  });

  it('answers the Meta handshake with the bare challenge', async () => {
    expect(webhookUrl).toContain(WHATSAPP_IDS.receiveWebhook);
    const response = await fetch(`${webhookUrl}?hub.mode=subscribe&hub.verify_token=integration-verify&hub.challenge=987`);
    expect([response.status, await response.text()]).toEqual([200, '987']);
    expect((await fetch(`${webhookUrl}?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=987`)).status).toBe(403);
  });

  it('refuses a message that Meta did not sign', async () => {
    const text = `forged ${randomUUID()}`;
    expect((await deliver(inbound({ type: 'text', text: { body: text } }), 'wrong')).status).toBe(401);
    expect(await findMessages(text)).toEqual([]);
  });

  it('receives a message on a new person, and sends the reply', async () => {
    const text = `Price please ${randomUUID()}`;
    expect((await deliver(inbound({ type: 'text', text: { body: text } }))).ok).toBe(true);
    const received = await waitForMessage(text);

    const { people } = await graphql<{ people: { edges: { node: { name: { firstName: string }; phones: { primaryPhoneNumber: string; primaryPhoneCallingCode: string } } }[] } }>(
      'query ($number: String) { people(filter: { phones: { primaryPhoneNumber: { eq: $number } } }) { edges { node { name { firstName } phones { primaryPhoneNumber primaryPhoneCallingCode } } } } }',
      { number: CUSTOMER_NUMBER },
    );
    expect(people.edges.map(({ node }) => node)).toEqual([{ name: { firstName: 'Testa' }, phones: { primaryPhoneNumber: CUSTOMER_NUMBER, primaryPhoneCallingCode: '+91' } }]);

    const reply = `Our reply ${randomUUID()}`;
    await send(received.messageThreadId, reply);
    expect(meta.sentBodies().at(-1)).toMatchObject({ to: CUSTOMER, type: 'text', text: { body: reply } });
    expect((await waitForMessage(reply)).messageThreadId).toBe(received.messageThreadId);
  });

  it('stores a received file', async () => {
    const caption = `Spec sheet ${randomUUID()}`;
    await deliver(inbound({ type: 'document', document: { id: 'media-1', mime_type: 'application/pdf', filename: 'spec.pdf', caption } }));
    await waitForMessage(caption);
    await vi.waitFor(() => expect(meta.requests.some(({ path }) => path === '/download')).toBe(true), { timeout: 20_000 });
  });

  it('writes first to a person only through the approved template', async () => {
    const { createPerson } = await graphql<{ createPerson: { id: string } }>(
      'mutation ($data: PersonCreateInput!) { createPerson(data: $data) { id } }',
      { data: { name: { firstName: 'Opening', lastName: 'Test' }, phones: { primaryPhoneNumber: `+918${CUSTOMER_NUMBER.slice(1)}` } } },
    );
    const start = (text: string) =>
      metadata<{ startAppChannelConversation: { messageThreadId: string } }>(
        'mutation ($input: StartAppChannelConversationInput!) { startAppChannelConversation(input: $input) { messageThreadId } }',
        { input: { messageChannelId, personId: createPerson.id, text, idempotencyKey: randomUUID() } },
      );
    const sentBefore = meta.sentBodies().length;
    await expect(start('not a test number')).rejects.toThrow();
    await setApplicationVariable('CTA_WHATSAPP_TEST_RECIPIENTS', `+${CUSTOMER}, +918${CUSTOMER_NUMBER.slice(1)}`);
    await expect(start('no template yet')).rejects.toThrow();
    expect(meta.sentBodies()).toHaveLength(sentBefore);

    await setApplicationVariable('CTA_WHATSAPP_OPENING_TEMPLATE', 'cta_opening');
    const text = `Introducing CTA ${randomUUID()}`;
    await start(text);
    expect(meta.sentBodies().at(-1)).toMatchObject({ to: `918${CUSTOMER_NUMBER.slice(1)}`, type: 'template', template: { name: 'cta_opening' } });
    await waitForMessage(text);
  });

  it('raises a task when WhatsApp reports a message was not delivered', async () => {
    await deliver({ statuses: [{ id: `wamid.${randomUUID()}`, status: 'failed', recipient_id: CUSTOMER, errors: [{ code: 131026 }] }] });
    await vi.waitFor(async () => expect(await findTasks(`WhatsApp message to +${CUSTOMER} was not delivered`)).toHaveLength(1), { timeout: 40_000, interval: 1_000 });
  });
});
