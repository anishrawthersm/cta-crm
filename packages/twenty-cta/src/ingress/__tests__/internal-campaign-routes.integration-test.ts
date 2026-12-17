import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createChannelConnection } from '../../platform/connections/connection-store.js';
import { withTenantTransaction } from '../../platform/database/tenant-transaction.js';
import { startTestIngress, type TestIngress } from '../../testing/start-test-ingress.js';
import { createTestPool, resetTestDatabase, WORKSPACE_A, WORKSPACE_B } from '../../testing/test-database.js';

const pool = createTestPool();
const TOKEN = 'z'.repeat(40);
let ingress: TestIngress;

const call = (path: string, { workspace = WORKSPACE_A, body }: { workspace?: string; body?: unknown } = {}) =>
  fetch(`${ingress.baseUrl}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { authorization: `Bearer ${TOKEN}`, 'x-cta-workspace-id': workspace, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

describe('internal campaign routes', () => {
  beforeEach(async () => {
    await resetTestDatabase(pool);
    ingress = await startTestIngress(pool, { CTA_INTERNAL_API_TOKEN: TOKEN });
  });
  afterEach(() => ingress.close());
  afterAll(() => pool.end());

  it('records verification evidence per workspace and rejects bad statuses', async () => {
    const recorded = await call('/internal/v1/email-verifications', { body: { verifications: [{ email: 'Buyer@Example.com', status: 'valid', verifiedAt: '2026-12-16T10:00:00Z' }, { email: 'guess@example.com', status: 'valid', guessed: true }] } });
    expect(await recorded.json()).toEqual({ recorded: 2 });
    expect((await call('/internal/v1/email-verifications', { body: { verifications: [{ email: 'x@example.com', status: 'probably' }] } })).status).toBe(400);

    const rows = async (workspaceId: string) => (await withTenantTransaction(pool, workspaceId, (client) => client.query('SELECT contact_point_key, status, guessed, verifier FROM cta.email_verification ORDER BY 1'))).rows;
    expect(await rows(WORKSPACE_A)).toEqual([
      { contact_point_key: 'email:buyer@example.com', status: 'valid', guessed: false, verifier: 'listclean' },
      { contact_point_key: 'email:guess@example.com', status: 'valid', guessed: true, verifier: 'listclean' },
    ]);
    expect(await rows(WORKSPACE_B)).toEqual([]);
  });

  it('reports a campaign from its own workspace and says opens are not measured', async () => {
    const connection = await createChannelConnection(pool, { workspaceId: WORKSPACE_A, adapterKey: 'email-ses', displayName: 'ESP', state: 'connected', credentialRef: 'env:X', settings: { fromAddress: 'info@example.com' } });
    const queued = await call('/internal/v1/messages', { body: { logicalSendId: 'campaign:c9:p1', campaignId: 'c9', connectionId: connection.id, purpose: 'marketing', listId: 'price-list', to: 'b1@example.com', subject: 'Prices', text: 'Hello', recipientVerification: { status: 'valid' } } });
    expect(queued.status).toBe(202);

    expect(await (await call('/internal/v1/campaigns/c9/report')).json()).toMatchObject({ campaignId: 'c9', recipients: 1, waiting: { due_later: 1 }, opensMeasured: false });
    expect(await (await call('/internal/v1/campaigns/c9/report', { workspace: WORKSPACE_B })).json()).toMatchObject({ recipients: 0 });
  });
});
