import { afterAll, afterEach, describe, expect, it } from 'vitest';

import { runMigrations } from '../../platform/database/migrate.js';
import { startTestIngress, type TestIngress } from '../../testing/start-test-ingress.js';
import { createTestPool, dropCtaSchema } from '../../testing/test-database.js';
import pg from 'pg';

const pool = createTestPool();
let ingress: TestIngress | undefined;

describe('ingress health and readiness', () => {
  afterEach(async () => {
    await ingress?.close();
    ingress = undefined;
  });
  afterAll(() => pool.end());

  it('is live but not ready before migrations run, and ready after', async () => {
    await dropCtaSchema(pool);
    ingress = await startTestIngress(pool, {});

    expect((await fetch(`${ingress.baseUrl}/healthz`)).status).toBe(200);

    const notReady = await fetch(`${ingress.baseUrl}/readyz`);
    expect(notReady.status).toBe(503);
    expect(await notReady.json()).toEqual({
      status: 'not_ready',
      pendingMigrations: ['0001_foundation', '0002_mail_sync', '0003_ai_gateway', '0004_consent', '0005_outbound_email', '0006_outbound_messaging', '0007_webhooks', '0008_erasure', '0009_lead_capture', '0010_campaign_sends', '0011_service_keys_audit', '0012_operator_controls', '0013_erasure_lead_capture'],
    });

    await runMigrations(pool);

    const ready = await fetch(`${ingress.baseUrl}/readyz`);
    expect(ready.status).toBe(200);
    expect(await ready.json()).toEqual({ status: 'ready' });
  });

  it('reports not ready when the database is unreachable', async () => {
    const unreachablePool = new pg.Pool({
      connectionString: 'postgres://postgres:postgres@127.0.0.1:1/none',
      connectionTimeoutMillis: 500,
    });
    ingress = await startTestIngress(unreachablePool, {});

    const response = await fetch(`${ingress.baseUrl}/readyz`);

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ status: 'not_ready', reason: 'database_unreachable' });
    await ingress.close();
    ingress = undefined;
    await unreachablePool.end();
  });

  it('answers unknown routes and wrong methods with problem details', async () => {
    await runMigrations(pool);
    ingress = await startTestIngress(pool, {});

    const unknown = await fetch(`${ingress.baseUrl}/nope`);
    const wrongMethod = await fetch(
      `${ingress.baseUrl}/ingress/v1/connections/aaaaaaaa-0000-4000-8000-000000000000/webhook`,
      { method: 'PUT' },
    );

    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toMatchObject({ code: 'NOT_FOUND' });
    expect(wrongMethod.status).toBe(405);
    expect(wrongMethod.headers.get('allow')).toBe('GET, POST');
  });
});
