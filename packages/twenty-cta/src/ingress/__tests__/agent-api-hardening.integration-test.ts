import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import { setWebhookActive } from '../../outbound/webhooks/webhook.service.js';
import { createServiceKey, listServiceKeys, revokeServiceKey } from '../../platform/service-keys/service-key.store.js';
import { startTestIngress, type TestIngress } from '../../testing/start-test-ingress.js';
import { createTestPool, resetTestDatabase, WORKSPACE_A, WORKSPACE_B } from '../../testing/test-database.js';

const pool = createTestPool();
const ADMIN = 'z'.repeat(40);
const ENVIRONMENT = { CTA_INTERNAL_API_TOKEN: ADMIN, CTA_API_ENQUIRY_ENABLED: 'true' };
let ingress: TestIngress;

const call = (path: string, { token = ADMIN, workspace = WORKSPACE_A, method, body, headers = {} }: { token?: string; workspace?: string; method?: string; body?: unknown; headers?: Record<string, string> } = {}) =>
  fetch(`${ingress.baseUrl}${path}`, {
    method: method ?? (body === undefined ? 'GET' : 'POST'),
    headers: { authorization: `Bearer ${token}`, 'x-cta-workspace-id': workspace, 'content-type': 'application/json', ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

const key = async (name: string, scopes: string[], workspace = WORKSPACE_A, now?: Date, lifetimeDays?: number) =>
  (await createServiceKey(pool, workspace, { name, scopes, createdBy: 'test', ...(lifetimeDays === undefined ? {} : { lifetimeDays }) }, now)).key;

const auditRows = async (workspaceId = WORKSPACE_A) =>
  (await pool.query('SELECT principal, key_id, action, method, path, target_id, status, outcome, code, correlation_id FROM cta.api_audit WHERE workspace_id = $1 ORDER BY id', [workspaceId])).rows;

const WEBHOOK = { name: 'purchase-agent', url: 'https://agents.example.test/cta', eventTypes: ['comm.delivery.*'], secretRef: 'env:CTA_WEBHOOK_SECRET_PURCHASE' };

describe('agent API hardening', () => {
  beforeEach(async () => {
    await resetTestDatabase(pool);
    ingress = await startTestIngress(pool, ENVIRONMENT);
  });
  afterEach(() => ingress.close());
  afterAll(() => pool.end());

  it('keeps the shared internal token working as an admin key, with a correlation ID on every answer', async () => {
    const health = await call('/internal/v1/health', { headers: { 'x-correlation-id': 'agent-run-42' } });
    expect(health.status).toBe(200);
    expect(health.headers.get('x-correlation-id')).toBe('agent-run-42');

    const suppressed = await call('/internal/v1/suppressions', { body: { email: 'stop@example.com', actor: 'anish' } });
    expect(await suppressed.json()).toEqual({ outcome: 'added' });

    const unknown = await call('/internal/v1/nothing-here');
    expect(unknown.status).toBe(404);
    expect(unknown.headers.get('content-type')).toBe('application/problem+json');
    expect(await unknown.json()).toMatchObject({ code: 'NOT_FOUND', correlationId: unknown.headers.get('x-correlation-id') });

    expect((await auditRows()).map((row) => [row.principal, row.action, row.status, row.outcome])).toEqual([
      ['admin-token', 'health.read', 200, 'ok'],
      ['admin-token', 'suppressions.add', 200, 'ok'],
      ['admin-token', 'unknown', 404, 'refused'],
    ]);
  });

  it('refuses a key without the scope, and a key from another workspace', async () => {
    const reader = await key('dashboard', ['read-only']);

    expect((await call('/internal/v1/health', { token: reader })).status).toBe(200);

    const refused = await call('/internal/v1/suppressions', { token: reader, body: { email: 'stop@example.com', actor: 'agent' } });
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ code: 'SCOPE_REQUIRED', requiredScope: 'suppressions:write' });
    expect((await call('/internal/v1/audit', { token: reader })).status).toBe(403);

    expect(await (await call('/internal/v1/health', { token: reader, workspace: WORKSPACE_B })).json()).toMatchObject({ code: 'UNAUTHORIZED' });
    expect(await (await call('/internal/v1/health', { token: `${reader.slice(0, -2)}xx` })).json()).toMatchObject({ code: 'UNAUTHORIZED' });
    expect(await (await call('/internal/v1/health', { token: reader, workspace: 'not-a-uuid' })).json()).toMatchObject({ code: 'WORKSPACE_REQUIRED' });

    const rows = await auditRows();
    expect(rows.map((row) => [row.principal, row.action, row.status, row.code])).toEqual([
      ['dashboard', 'health.read', 200, null],
      ['dashboard', 'suppressions.add', 403, 'SCOPE_REQUIRED'],
      ['dashboard', 'audit.read', 403, 'SCOPE_REQUIRED'],
    ]);
    expect(await auditRows(WORKSPACE_B)).toEqual([]);
  });

  it('refuses expired and revoked keys with their own codes and records the refusal', async () => {
    const expired = await key('old-agent', ['read-only'], WORKSPACE_A, new Date('2026-01-01T00:00:00Z'), 30);
    const revoked = await key('sales-agent', ['read-only']);
    expect(await revokeServiceKey(pool, WORKSPACE_A, 'sales-agent')).toBe(true);

    const expiredReply = await call('/internal/v1/health', { token: expired });
    expect([expiredReply.status, ((await expiredReply.json()) as { code: string }).code]).toEqual([401, 'KEY_EXPIRED']);
    const revokedReply = await call('/internal/v1/health', { token: revoked });
    expect([revokedReply.status, ((await revokedReply.json()) as { code: string }).code]).toEqual([401, 'KEY_REVOKED']);

    expect((await auditRows()).map((row) => [row.principal, row.code])).toEqual([['old-agent', 'KEY_EXPIRED'], ['sales-agent', 'KEY_REVOKED']]);

    // A revoked name can be issued again; the new key works and the old one stays refused.
    const reissued = await key('sales-agent', ['read-only']);
    expect((await call('/internal/v1/health', { token: reissued })).status).toBe(200);
    expect((await call('/internal/v1/health', { token: revoked })).status).toBe(401);
    expect((await listServiceKeys(pool, WORKSPACE_A)).map((summary) => [summary.name, summary.status])).toEqual([['old-agent', 'expired'], ['sales-agent', 'revoked'], ['sales-agent', 'active']]);
  });

  it('lets an enquiries:write key post partner enquiries and audits the call', async () => {
    const agent = await key('purchase-agent', ['enquiries:write']);
    const reader = await key('dashboard', ['read-only']);
    const form = { name: 'Mira Example', company: 'Example Foods GmbH', email: 'buyer@example.test', country: 'Germany', product: 'Ashwagandha extract 5%', quantity: '500 kg', external_id: 'AGENT-9' };

    expect(await (await call('/internal/v1/enquiries', { token: reader, body: form })).json()).toEqual({ status: 'refused', code: 'SCOPE_REQUIRED' });
    const accepted = await call('/internal/v1/enquiries', { token: agent, body: form });
    expect(accepted.status).toBe(202);
    const { submissionId } = (await accepted.json()) as { submissionId: string };

    const rows = await auditRows();
    expect(rows.map((row) => [row.principal, row.action, row.status, row.code])).toEqual([
      ['dashboard', 'enquiries.create', 403, 'SCOPE_REQUIRED'],
      ['purchase-agent', 'enquiries.create', 202, 'ACCEPTED'],
    ]);
    expect(rows[1]?.target_id).toBe(submissionId);
    expect(JSON.stringify(rows)).not.toMatch(/buyer@example|Ashwagandha|cta_sk_/);
  });

  it('returns versions on reads and refuses a stale or unversioned write', async () => {
    const manager = await key('webhook-admin', ['webhooks:manage']);
    const created = await call('/internal/v1/webhook-subscriptions', { token: manager, body: WEBHOOK });
    expect(created.status).toBe(201);
    expect(created.headers.get('etag')).toBe('"1"');
    const { id } = (await created.json()) as { id: string };
    expect(JSON.stringify(await (await call(`/internal/v1/webhook-subscriptions/${id}`)).json())).not.toContain('CTA_WEBHOOK_SECRET');

    const read = await call(`/internal/v1/webhook-subscriptions/${id}`, { token: manager });
    expect([read.headers.get('etag'), ((await read.json()) as { version: number }).version]).toEqual(['"1"', 1]);

    const unversioned = await call(`/internal/v1/webhook-subscriptions/${id}`, { token: manager, method: 'PATCH', body: { active: false } });
    expect([unversioned.status, ((await unversioned.json()) as { code: string }).code]).toEqual([428, 'VERSION_REQUIRED']);

    const updated = await call(`/internal/v1/webhook-subscriptions/${id}`, { token: manager, method: 'PATCH', body: { active: false }, headers: { 'if-match': '"1"' } });
    expect(updated.status).toBe(200);
    expect(await updated.json()).toMatchObject({ active: false, version: 2 });

    const stale = await call(`/internal/v1/webhook-subscriptions/${id}`, { token: manager, method: 'PATCH', body: { active: true }, headers: { 'if-match': '"1"' } });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ code: 'VERSION_CONFLICT', currentVersion: 2 });

    // A change made outside the API (the webhooks CLI) moves the version too.
    await setWebhookActive(pool, WORKSPACE_A, 'purchase-agent', true);
    expect((await call(`/internal/v1/webhook-subscriptions/${id}`, { token: manager, method: 'PATCH', body: { active: false }, headers: { 'if-match': '2' } })).status).toBe(409);
    expect(((await (await call('/internal/v1/webhook-subscriptions', { token: manager })).json()) as { items: unknown[] }).items).toMatchObject([{ id, active: true, version: 3 }]);

    expect((await call('/internal/v1/webhook-subscriptions', { token: manager, body: WEBHOOK })).status).toBe(409);
    expect((await call(`/internal/v1/webhook-subscriptions/${id}`, { token: manager, method: 'DELETE' })).status).toBe(405);
  });

  it('serves the audit trail with filters and cursor pages, and only to audit:read', async () => {
    const reader = await key('dashboard', ['read-only']);
    const auditor = await key('auditor', ['audit:read']);
    for (let index = 0; index < 3; index += 1) await call('/internal/v1/health', { token: reader });
    await call('/internal/v1/ai/spend');

    const first = await (await call('/internal/v1/audit?key=dashboard&limit=2', { token: auditor })).json() as { items: { principal: string; action: string }[]; nextCursor: string | null };
    expect(first.items).toHaveLength(2);
    expect(first.items.every((item) => item.principal === 'dashboard')).toBe(true);
    const second = await (await call(`/internal/v1/audit?key=dashboard&limit=2&cursor=${first.nextCursor}`, { token: auditor })).json() as typeof first;
    expect(second.items).toHaveLength(1);
    expect(second.nextCursor).toBeNull();

    const byAction = await (await call('/internal/v1/audit?action=ai.spend', { token: auditor })).json() as typeof first;
    expect(byAction.items.map((item) => item.principal)).toEqual(['admin-token']);

    const auditorId = (await listServiceKeys(pool, WORKSPACE_A)).find((summary) => summary.name === 'auditor')?.id as string;
    const byKeyId = await (await call(`/internal/v1/audit?key=${auditorId}`, { token: auditor })).json() as typeof first;
    expect(byKeyId.items.map((item) => item.action)).toEqual(['audit.read', 'audit.read', 'audit.read']);

    const future = await (await call('/internal/v1/audit?from=2099-01-01T00:00:00Z', { token: auditor })).json() as typeof first;
    expect(future.items).toEqual([]);
    expect(await (await call('/internal/v1/audit?limit=5000', { token: auditor })).json()).toMatchObject({ code: 'INVALID_AUDIT_QUERY' });
    expect(await (await call('/internal/v1/audit', { token: auditor, workspace: WORKSPACE_B })).json()).toMatchObject({ code: 'UNAUTHORIZED' });
  });
});
