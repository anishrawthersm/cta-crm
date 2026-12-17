import { randomUUID } from 'node:crypto';

import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import { recordEmailVerifications } from '../../../domain/policy/email-verification-store.js';
import { dispatchDueEmails, enqueueEmail, getDeliveryAttempt } from '../../../outbound/email/email-dispatch.service.js';
import type { EmailProvider, OutboundEmail } from '../../../outbound/email/email-provider.type.js';
import { dispatchDueMessages, enqueueMessage, getMessageAttempt } from '../../../outbound/messaging/message-dispatch.service.js';
import type { MessagingProvider, OutboundMessage } from '../../../outbound/messaging/messaging-provider.type.js';
import { createChannelConnection } from '../../connections/connection-store.js';
import { withTenantTransaction } from '../../database/tenant-transaction.js';
import { createServiceKey } from '../../service-keys/service-key.store.js';
import { createSilentLogger } from '../../../testing/silent-logger.js';
import { startTestIngress, type TestIngress } from '../../../testing/start-test-ingress.js';
import { createTestPool, resetTestDatabase, WORKSPACE_A, WORKSPACE_B } from '../../../testing/test-database.js';
import { changePause, getCurrentSettings, listSettingsVersions, previewSettingsChange, publishSettingsPreview } from '../operator-settings.store.js';

const pool = createTestPool();
const logger = createSilentLogger();
const ADMIN = 'q'.repeat(40);
// Made-up CTA-like setup on example domains: info@example.com is the capped sender here.
const RULES = {
  CTA_OUTBOUND_EMAIL_ENABLED: 'true', CTA_OUTBOUND_MESSAGING_ENABLED: 'true', CTA_EMAIL_CAPPED_SENDERS: 'info@example.com',
  CTA_EMAIL_DAILY_EXTERNAL_CAP: '3', CTA_EMAIL_BLOCKED_SENDERS: 'mail@example.com', CTA_EMAIL_INTERNAL_DOMAINS: 'cta.example', CTA_INTERNAL_API_TOKEN: ADMIN,
};
const NOW = new Date(Date.now() + 60_000);

const fakeEsp = () => {
  const sent: OutboundEmail[] = [];
  const provider: EmailProvider = { key: 'fake', kind: 'esp', feedbackAdapterKey: undefined, send: async (message) => (sent.push(message), { outcome: 'provider_accepted', providerMessageId: `msg-${sent.length}` }) };
  return { provider, sent };
};

const fakeWhatsApp = () => {
  const sent: OutboundMessage[] = [];
  const provider: MessagingProvider = { key: 'fake', channel: 'whatsapp', send: async (message) => (sent.push(message), { outcome: 'provider_accepted', providerMessageId: `wa-${sent.length}` }) };
  return { provider, sent };
};

const liveSender = async (adapterKey: string, settings: Record<string, unknown>, extra: { webhookSecretRef?: string } = {}) => {
  const connection = await createChannelConnection(pool, { workspaceId: WORKSPACE_A, adapterKey, displayName: adapterKey, state: 'connected', credentialRef: 'env:CTA_TEST_SENDER_SECRET', settings, ...extra });
  await withTenantTransaction(pool, WORKSPACE_A, (client) => client.query('UPDATE cta.channel_connection SET live_send_enabled = true WHERE id = $1', [connection.id]));
  return connection.id;
};

const email = (connectionId: string, to: string, campaignId?: string) =>
  enqueueEmail(pool, WORKSPACE_A, { logicalSendId: randomUUID(), connectionId, purpose: 'transactional', to, subject: 'Your quotation', text: 'Dear buyer, the quotation is attached.', ...(campaignId === undefined ? {} : { campaignId }) });

const dispatchEmail = (provider: EmailProvider, now = NOW) =>
  dispatchDueEmails({ pool, workspaceId: WORKSPACE_A, providerFor: () => provider, logger, environment: RULES, now: () => now, batchSize: 50 });

const owner = { actor: 'owner', principal: 'test' };
const pause = (target: Parameters<typeof changePause>[2]['target'], reason = 'checking the list') => changePause(pool, WORKSPACE_A, { kind: 'pause', target, reason, ...owner });
const resume = (target: Parameters<typeof changePause>[2]['target']) => changePause(pool, WORKSPACE_A, { kind: 'resume', target, ...owner });

describe('operator controls', () => {
  beforeEach(() => resetTestDatabase(pool));
  afterAll(() => pool.end());

  it('holds a queued email while its channel is paused and releases it on resume', async () => {
    const { provider, sent } = fakeEsp();
    const sender = await liveSender('email-ses', { fromAddress: 'sales@cta.example' });
    const queued = await email(sender, 'colleague@cta.example');

    expect(await pause({ scope: 'channel', target: 'email' })).toEqual({ outcome: 'paused', version: 1, released: 0 });
    expect(await dispatchEmail(provider)).toMatchObject({ sent: 0, deferred: 1, blocked: 0 });
    expect(await dispatchEmail(provider)).toMatchObject({ sent: 0, deferred: 0 });
    expect(await getDeliveryAttempt(pool, WORKSPACE_A, queued.attemptId)).toMatchObject({ state: 'scheduled', eligibility: { decision: 'deny', reason: 'paused_channel' } });

    expect(await resume({ scope: 'channel', target: 'email' })).toEqual({ outcome: 'resumed', version: 2, released: 1 });
    expect(await resume({ scope: 'channel', target: 'email' })).toMatchObject({ outcome: 'not_paused', version: 2 });
    expect(await dispatchEmail(provider)).toMatchObject({ sent: 1 });
    expect(sent.map((message) => message.to)).toEqual(['colleague@cta.example']);
  });

  it('holds only the paused campaign and leaves other sends alone', async () => {
    const { provider, sent } = fakeEsp();
    const sender = await liveSender('email-ses', { fromAddress: 'sales@cta.example' });
    const held = await email(sender, 'a@cta.example', 'dec-price-list');
    await email(sender, 'b@cta.example', 'jan-price-list');
    await email(sender, 'c@cta.example');

    await pause({ scope: 'campaign', target: 'dec-price-list' });
    expect(await dispatchEmail(provider)).toMatchObject({ sent: 2, deferred: 1 });
    expect(sent.map((message) => message.to).sort()).toEqual(['b@cta.example', 'c@cta.example']);
    expect(await getDeliveryAttempt(pool, WORKSPACE_A, held.attemptId)).toMatchObject({ state: 'scheduled', eligibility: { reason: 'paused_campaign' } });
  });

  it('holds email and WhatsApp alike under a workspace pause, then a sender pause holds one sender only', async () => {
    const mail = fakeEsp();
    const whatsapp = fakeWhatsApp();
    const info = await liveSender('email-ses', { fromAddress: 'info@example.com' });
    const sales = await liveSender('email-ses', { fromAddress: 'sales@cta.example' });
    const wa = await liveSender('whatsapp-cloud-send', {});
    await email(info, 'x@cta.example');
    await email(sales, 'y@cta.example');
    const message = await enqueueMessage(pool, WORKSPACE_A, { logicalSendId: randomUUID(), connectionId: wa, channel: 'whatsapp', purpose: 'transactional', to: '98765 43210', template: { name: 'quote_ready', language: 'en', parameters: ['Q-17'] } });

    await pause({ scope: 'workspace', target: null }, 'year-end check');
    await pause({ scope: 'sender', target: 'INFO@example.com' });
    expect(await dispatchEmail(mail.provider)).toMatchObject({ sent: 0, deferred: 2 });
    expect(await dispatchDueMessages({ pool, workspaceId: WORKSPACE_A, providerFor: () => whatsapp.provider, logger, environment: RULES, now: () => NOW })).toMatchObject({ sent: 0, deferred: 1 });
    expect(await getMessageAttempt(pool, WORKSPACE_A, message.attemptId)).toMatchObject({ state: 'scheduled' });

    expect(await resume({ scope: 'workspace', target: null })).toMatchObject({ outcome: 'resumed', released: 3 });
    expect(await dispatchEmail(mail.provider)).toMatchObject({ sent: 1, deferred: 1 });
    expect(mail.sent.map((sentMail) => sentMail.to)).toEqual(['y@cta.example']);
    expect(await dispatchDueMessages({ pool, workspaceId: WORKSPACE_A, providerFor: () => whatsapp.provider, logger, environment: RULES, now: () => NOW })).toMatchObject({ sent: 1 });
  });

  it('publishes a settings change only through a preview, and the lower cap applies at dispatch', async () => {
    const { provider, sent } = fakeEsp();
    const info = await liveSender('email-ses', { fromAddress: 'info@example.com' });
    await recordEmailVerifications(pool, WORKSPACE_A, [{ email: 'b1@example.com', status: 'valid' }, { email: 'b2@example.com', status: 'valid' }]);

    const preview = await previewSettingsChange(pool, WORKSPACE_A, { change: { emailDailyExternalCap: 1 }, actor: 'owner' }, NOW);
    expect(preview).toMatchObject({ outcome: 'previewed', baseVersion: 0, diff: [{ path: 'emailDailyExternalCap', from: null, to: 1 }] });
    if (preview.outcome !== 'previewed') throw new Error('expected a preview');
    expect(await getCurrentSettings(pool, WORKSPACE_A)).toMatchObject({ version: 0, settings: { emailDailyExternalCap: null } });

    const stale = await previewSettingsChange(pool, WORKSPACE_A, { change: { emailDailyExternalCap: 2 }, actor: 'owner' }, NOW);
    expect(await publishSettingsPreview(pool, WORKSPACE_A, preview.previewId, { actor: 'owner', note: 'slow start for new list', principal: 'test' }, NOW)).toEqual({ outcome: 'published', version: 1, released: 0 });
    expect(await publishSettingsPreview(pool, WORKSPACE_A, preview.previewId, { actor: 'owner', note: 'again', principal: 'test' }, NOW)).toEqual({ outcome: 'already_published' });
    if (stale.outcome !== 'previewed') throw new Error('expected a preview');
    expect(await publishSettingsPreview(pool, WORKSPACE_A, stale.previewId, { actor: 'owner', note: 'stale', principal: 'test' }, NOW)).toEqual({ outcome: 'conflict', currentVersion: 1 });
    const late = await previewSettingsChange(pool, WORKSPACE_A, { change: { emailDailyExternalCap: 2 }, actor: 'owner' }, NOW);
    if (late.outcome !== 'previewed') throw new Error('expected a preview');
    expect(await publishSettingsPreview(pool, WORKSPACE_A, late.previewId, { actor: 'owner', note: 'late', principal: 'test' }, new Date(NOW.getTime() + 2 * 3_600_000))).toEqual({ outcome: 'expired' });
    expect(await previewSettingsChange(pool, WORKSPACE_A, { change: { emailDailyExternalCap: 1 }, actor: 'owner' }, NOW)).toEqual({ outcome: 'no_change', baseVersion: 1 });

    const first = await email(info, 'b1@example.com');
    const second = await email(info, 'b2@example.com');
    expect(await dispatchEmail(provider)).toMatchObject({ sent: 1, deferred: 1 });
    expect(sent).toHaveLength(1);
    const waiting = [await getDeliveryAttempt(pool, WORKSPACE_A, first.attemptId), await getDeliveryAttempt(pool, WORKSPACE_A, second.attemptId)].find((attempt) => attempt?.state === 'scheduled');
    expect(waiting?.eligibility?.reason).toBe('cta_daily_cap_reached');
  });

  it('restores an earlier version as a new version and never edits a saved one', async () => {
    const capped = await previewSettingsChange(pool, WORKSPACE_A, { change: { emailDailyExternalCap: 5 }, actor: 'owner' }, NOW);
    if (capped.outcome !== 'previewed') throw new Error('expected a preview');
    await publishSettingsPreview(pool, WORKSPACE_A, capped.previewId, { actor: 'owner', note: 'cap 5', principal: 'test' }, NOW);
    await pause({ scope: 'campaign', target: 'dec-price-list' });

    const restore = await previewSettingsChange(pool, WORKSPACE_A, { restoreVersion: 1, actor: 'owner' }, NOW);
    expect(restore).toMatchObject({ outcome: 'previewed', baseVersion: 2, restoredFrom: 1, diff: [{ path: 'pauses.campaign:dec-price-list', to: null }] });
    expect(await previewSettingsChange(pool, WORKSPACE_A, { restoreVersion: 9, actor: 'owner' }, NOW)).toEqual({ outcome: 'unknown_version' });
    if (restore.outcome !== 'previewed') throw new Error('expected a preview');
    expect(await publishSettingsPreview(pool, WORKSPACE_A, restore.previewId, { actor: 'owner', note: 'back to version 1', principal: 'test' }, NOW)).toMatchObject({ outcome: 'published', version: 3 });

    const versions = await listSettingsVersions(pool, WORKSPACE_A);
    expect(versions.map((version) => [version.version, version.changeKind, version.restoredFrom, version.note, version.createdBy])).toEqual([
      [3, 'restore', 1, 'back to version 1', 'owner'],
      [2, 'pause', null, 'checking the list', 'owner'],
      [1, 'publish', null, 'cap 5', 'owner'],
    ]);
    expect(versions[0]?.settings).toEqual(versions[2]?.settings);

    await expect(withTenantTransaction(pool, WORKSPACE_A, (client) => client.query("UPDATE cta.operator_settings_version SET note = 'changed' WHERE version = 1"))).rejects.toThrow(/immutable|permission denied/);
    await expect(withTenantTransaction(pool, WORKSPACE_A, (client) => client.query('DELETE FROM cta.operator_settings_version'))).rejects.toThrow(/immutable|permission denied/);
    expect(await getCurrentSettings(pool, WORKSPACE_B)).toMatchObject({ version: 0, settings: { pauses: [] } });
  });

  describe('through the internal API', () => {
    let ingress: TestIngress;
    beforeEach(async () => {
      ingress = await startTestIngress(pool, RULES);
    });
    afterEach(() => ingress.close());

    const call = (path: string, token: string, body?: unknown) =>
      fetch(`${ingress.baseUrl}${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { authorization: `Bearer ${token}`, 'x-cta-workspace-id': WORKSPACE_A, 'content-type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    const key = async (name: string, scopes: string[]) => (await createServiceKey(pool, WORKSPACE_A, { name, scopes, createdBy: 'test' })).key;

    it('needs the controls:manage scope to pause or change settings, while read-only may look', async () => {
      const reader = await key('dashboard', ['read-only']);
      const operator = await key('owner-console', ['controls:manage']);

      expect((await call('/internal/v1/operator/status', reader)).status).toBe(200);
      const refused = await call('/internal/v1/operator/pauses', reader, { scope: 'workspace', reason: 'stop', actor: 'agent' });
      expect(refused.status).toBe(403);
      expect(await refused.json()).toMatchObject({ code: 'SCOPE_REQUIRED', requiredScope: 'controls:manage' });
      expect((await call('/internal/v1/operator/settings/previews', reader, { change: { emailDailyExternalCap: 1 }, actor: 'agent' })).status).toBe(403);

      expect((await call('/internal/v1/operator/pauses', operator, { scope: 'channel', target: 'fax', reason: 'x', actor: 'anish' })).status).toBe(400);
      const paused = await call('/internal/v1/operator/pauses', operator, { scope: 'workspace', reason: 'year-end check', actor: 'anish' });
      expect(await paused.json()).toEqual({ outcome: 'paused', version: 1, released: 0 });

      const preview = await call('/internal/v1/operator/settings/previews', operator, { change: { emailDailyExternalCap: 4 }, actor: 'anish' });
      expect(preview.status).toBe(201);
      const { previewId, diff } = (await preview.json()) as { previewId: string; diff: unknown[] };
      expect(diff).toEqual([{ path: 'emailDailyExternalCap', from: null, to: 4 }]);
      expect((await call(`/internal/v1/operator/settings/previews/${previewId}/publish`, operator, { actor: 'anish' })).status).toBe(400);
      const published = await call(`/internal/v1/operator/settings/previews/${previewId}/publish`, operator, { actor: 'anish', note: 'new list' });
      expect([published.status, await published.json()]).toEqual([201, { outcome: 'published', version: 2, released: 0 }]);
      const again = await call(`/internal/v1/operator/settings/previews/${previewId}/publish`, operator, { actor: 'anish', note: 'again' });
      expect([again.status, ((await again.json()) as { code: string }).code]).toEqual([409, 'PREVIEW_USED']);

      const settings = await call('/internal/v1/operator/settings', reader);
      expect(settings.headers.get('etag')).toBe('"2"');
      const versions = (await (await call('/internal/v1/operator/settings/versions', reader)).json()) as { items: { version: number; principal: string; createdBy: string }[] };
      expect(versions.items.map((version) => [version.version, version.principal, version.createdBy])).toEqual([[2, 'owner-console', 'anish'], [1, 'owner-console', 'anish']]);

      const audit = await pool.query("SELECT principal, action, status, target_id FROM cta.api_audit WHERE action LIKE 'operator.%' ORDER BY id");
      expect(audit.rows.filter((row) => row.action === 'operator.pause-change').map((row) => [row.principal, row.status, row.target_id])).toEqual([
        ['dashboard', 403, 'pauses'], ['owner-console', 400, 'pauses'], ['owner-console', 200, 'workspace'],
      ]);
    });

    it('shows switches, pauses, the cap, waiting sends and connections, without secrets', async () => {
      const info = await liveSender('email-ses', { fromAddress: 'info@example.com', apiKey: 'sk-live-should-never-show' }, { webhookSecretRef: 'env:CTA_SES_WEBHOOK_SECRET' });
      await recordEmailVerifications(pool, WORKSPACE_A, [{ email: 'buyer@example.com', status: 'valid' }]);
      await email(info, 'buyer@example.com', 'dec-price-list');
      await email(info, 'colleague@cta.example', 'dec-price-list');
      await pause({ scope: 'campaign', target: 'dec-price-list' });
      await dispatchEmail(fakeEsp().provider);

      const reply = await call('/internal/v1/operator/status', ADMIN);
      const text = await reply.text();
      const status = JSON.parse(text) as Record<string, unknown>;

      expect(status).toMatchObject({
        switches: { outboundEmail: true, outboundMessaging: true, webEnquiries: false, apiEnquiries: false, ai: false },
        settingsVersion: 1,
        pauses: [{ scope: 'campaign', target: 'dec-price-list', reason: 'checking the list', by: 'owner' }],
        emailCap: { cappedSenders: ['info@example.com'], sentToday: 0, cap: 3, environmentCap: 3, settingsCap: null },
        waiting: [{ channel: 'email', state: 'scheduled', reason: 'paused_campaign', count: 2 }],
        connections: [{ id: info, adapterKey: 'email-ses', state: 'connected', liveSendEnabled: true, fromAddress: 'info@example.com', credentialConfigured: true, syncError: false }],
      });
      expect(text).not.toMatch(/sk-live|env:|CTA_TEST_SENDER_SECRET|CTA_SES_WEBHOOK_SECRET|buyer@example|colleague@|quotation|qqqqqqqq/);
    });
  });
});
