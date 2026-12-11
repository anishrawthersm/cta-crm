import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import { checkContactEligibility } from '../../../domain/consent/consent-ledger.js';
import { createConsentRecordingPublisher } from '../../../domain/consent/consent-recording.publisher.js';
import { createChannelConnection } from '../../../platform/connections/connection-store.js';
import { createSilentLogger } from '../../../testing/silent-logger.js';
import { startTestIngress, type TestIngress } from '../../../testing/start-test-ingress.js';
import { createTestPool, resetTestDatabase, WORKSPACE_A } from '../../../testing/test-database.js';
import { runWorkerCycle } from '../../../worker/run-worker-cycle.js';
import { createDefaultAdapterRegistry } from '../../default-adapter-registry.js';
import { encryptWechatMessage, wechatSignature } from '../wechat-crypto.js';

const pool = createTestPool();
const CONNECTION = 'aaaaaaaa-0000-4000-8000-0000000000c2';
const AES_KEY = 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG';
const APP_ID = 'wx0000000000000001';
// The default registry reads the AES key from the process environment, as in production.
process.env.CTA_TEST_WECHAT_AES = AES_KEY;
let ingress: TestIngress;

describe('WeChat Official Account through the ingress and worker', () => {
  beforeEach(async () => {
    await resetTestDatabase(pool);
    await createChannelConnection(pool, {
      id: CONNECTION, workspaceId: WORKSPACE_A, adapterKey: 'wechat-official-account', displayName: 'WeChat OA (synthetic)', state: 'connected',
      webhookSecretRef: 'env:CTA_TEST_WECHAT_TOKEN',
      settings: { appId: APP_ID, encodingAesKeyRef: 'env:CTA_TEST_WECHAT_AES', verifyTokenRef: 'env:CTA_TEST_WECHAT_TOKEN' },
    });
    ingress = await startTestIngress(pool, { CTA_TEST_WECHAT_TOKEN: 'synthetictoken' });
  });
  afterEach(() => ingress.close());
  afterAll(() => pool.end());

  it('answers "success", stores a retried callback once and records the unsubscribe as an opt-out', async () => {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const encrypted = encryptWechatMessage(AES_KEY, `<xml><ToUserName>gh_1</ToUserName><FromUserName>oOpenId9</FromUserName><CreateTime>${timestamp}</CreateTime><MsgType>event</MsgType><Event>unsubscribe</Event></xml>`, APP_ID);
    const query = new URLSearchParams({ timestamp, nonce: 'n9', encrypt_type: 'aes', msg_signature: wechatSignature('synthetictoken', timestamp, 'n9', encrypted) });
    const post = () => fetch(`${ingress.baseUrl}/ingress/v1/connections/${CONNECTION}/webhook?${query}`, { method: 'POST', headers: { 'content-type': 'text/xml' }, body: `<xml><ToUserName>gh_1</ToUserName><Encrypt><![CDATA[${encrypted}]]></Encrypt></xml>` });

    const first = await post();
    const retry = await post();
    expect([first.status, await first.text()]).toEqual([200, 'success']);
    expect([retry.status, await retry.text()]).toEqual([200, 'success']);

    const logger = createSilentLogger();
    const types: string[] = [];
    await runWorkerCycle({ pool, adapterRegistry: createDefaultAdapterRegistry(), publisher: createConsentRecordingPublisher({ publish: async (envelope) => void types.push(envelope.type) }, pool, logger), logger });

    expect(types).toEqual(['comm.consent.changed']);
    expect(await checkContactEligibility(pool, WORKSPACE_A, { contactPoint: { channel: 'wechat', appId: APP_ID, openId: 'oOpenId9' }, purpose: 'service' })).toMatchObject({ decision: 'deny' });
  });
});
