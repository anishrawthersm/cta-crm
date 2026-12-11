import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createChannelConnection } from '../../platform/connections/connection-store.js';
import { startTestIngress, type TestIngress } from '../../testing/start-test-ingress.js';
import { createTestPool, resetTestDatabase, WORKSPACE_A, WORKSPACE_B } from '../../testing/test-database.js';

const pool = createTestPool();
const TOKEN = 'y'.repeat(40);
let ingress: TestIngress;

const call = (path: string, { workspace = WORKSPACE_A, body }: { workspace?: string; body?: unknown } = {}) =>
  fetch(`${ingress.baseUrl}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { authorization: `Bearer ${TOKEN}`, 'x-cta-workspace-id': workspace, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

describe('internal channel message routes', () => {
  beforeEach(async () => {
    await resetTestDatabase(pool);
    ingress = await startTestIngress(pool, { CTA_INTERNAL_API_TOKEN: TOKEN });
  });
  afterEach(() => ingress.close());
  afterAll(() => pool.end());

  it('queues a WhatsApp template once, exposes its status to its own workspace only, and rejects bad input', async () => {
    const connection = await createChannelConnection(pool, { workspaceId: WORKSPACE_A, adapterKey: 'whatsapp-cloud-send', displayName: 'WhatsApp', state: 'connected', credentialRef: 'env:X', settings: {} });
    const message = { logicalSendId: 'quote:17', connectionId: connection.id, channel: 'whatsapp', purpose: 'transactional', to: '+919876543210', template: { name: 'quote_ready', language: 'en', parameters: ['Q-17'] } };

    const first = await call('/internal/v1/channel-messages', { body: message });
    const queued = (await first.json()) as { operationId: string; statusUrl: string };
    expect(first.status).toBe(202);
    expect((await call('/internal/v1/channel-messages', { body: message })).status).toBe(200);

    expect(await (await call(queued.statusUrl)).json()).toMatchObject({ channel: 'whatsapp', state: 'scheduled' });
    expect((await call(queued.statusUrl, { workspace: WORKSPACE_B })).status).toBe(404);

    const invalid = await call('/internal/v1/channel-messages', { body: { ...message, logicalSendId: 'x', template: undefined } });
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({ code: 'INVALID_MESSAGE' });
  });
});
