import { describe, expect, it } from 'vitest';

import type { CanonicalEvent, ChannelAdapter } from '../../../contracts/channel-adapter.type.js';
import type { FetchLike } from '../../../outbound/email/email-provider.type.js';
import { createWechatOfficialAccountAdapter } from '../wechat-official-account.adapter.js';
import { decryptWechatMessage, encryptWechatMessage, parseFlatXml, wechatSignature } from '../wechat-crypto.js';
import { createWecomCustomerServiceAdapter } from '../wecom-customer-service.adapter.js';
import { fetchWecomKfPage } from '../wecom-kf-sync.js';

// Synthetic 43-character EncodingAESKey and identifiers; no real account.
const AES_KEY = 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG';
const TOKEN = 'synthetictoken';
const APP_ID = 'wx0000000000000001';
const CORP_ID = 'ww0000000000000001';
const environment = { CTA_TEST_WECHAT_AES: AES_KEY };
const connection = { connectionId: 'aaaaaaaa-0000-4000-8000-0000000000c1', workspaceId: '11111111-1111-4111-8111-111111111111', adapterKey: 'wechat-official-account' };

const now = new Date('2026-12-07T06:00:00Z');
const timestamp = String(Math.floor(now.getTime() / 1000));
const sealed = (inner: string, receiver = APP_ID) => {
  const encrypted = encryptWechatMessage(AES_KEY, inner, receiver);
  return { rawBody: Buffer.from(`<xml><ToUserName><![CDATA[gh_1]]></ToUserName><Encrypt><![CDATA[${encrypted}]]></Encrypt></xml>`), query: { timestamp, nonce: 'n1', encrypt_type: 'aes', msg_signature: wechatSignature(TOKEN, timestamp, 'n1', encrypted) } };
};
const textMessage = (content: string, msgId = '7000000000000001') =>
  `<xml><ToUserName><![CDATA[gh_1]]></ToUserName><FromUserName><![CDATA[oOpenId123]]></FromUserName><CreateTime>${timestamp}</CreateTime><MsgType><![CDATA[text]]></MsgType><Content><![CDATA[${content}]]></Content><MsgId>${msgId}</MsgId></xml>`;

const oa = createWechatOfficialAccountAdapter({ environment });
const oaSettings = { appId: APP_ID, encodingAesKeyRef: 'env:CTA_TEST_WECHAT_AES' };

const run = async (adapter: ChannelAdapter, rawBody: Buffer, settings: Record<string, unknown>) => {
  const events: CanonicalEvent[] = [];
  for await (const event of adapter.normalize({ receiptId: 'r1', connection, rawBody, receivedAt: now, providerTime: undefined, settings })) events.push(event);
  return events;
};

describe('WeChat crypto and XML', () => {
  it('round-trips the Tencent AES scheme and refuses unsafe XML', () => {
    expect(decryptWechatMessage(AES_KEY, encryptWechatMessage(AES_KEY, '<xml>hi 你好</xml>', APP_ID))).toEqual({ message: '<xml>hi 你好</xml>', receiverId: APP_ID });
    expect(parseFlatXml('<xml><A><![CDATA[x<y]]></A><B>1 &amp; 2</B></xml>')).toEqual({ A: 'x<y', B: '1 & 2' });
    expect(parseFlatXml('<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><xml><A>&e;</A></xml>')).toBeUndefined();
  });
});

describe('WeChat Official Account adapter', () => {
  it('answers the URL challenge only with the right signature', async () => {
    const query = { timestamp, nonce: 'n1', echostr: 'echo-123', signature: wechatSignature(TOKEN, timestamp, 'n1') };
    expect(await oa.verifySubscription?.({ connection, query, verifyToken: TOKEN })).toEqual({ status: 200, body: 'echo-123' });
    expect(await oa.verifySubscription?.({ connection, query: { ...query, signature: 'bad' }, verifyToken: TOKEN })).toEqual({ status: 403, body: 'forbidden' });
    expect(oa.acknowledgement?.body).toBe('success');
  });

  it('accepts safe-mode messages for this account only, deduped by MsgId', async () => {
    const message = sealed(textMessage('Need Ashwagandha 5% 1 MT'));
    const accept = (input: { rawBody: Buffer; query: Record<string, string> }, settings = oaSettings) =>
      oa.acceptWebhook({ connection, webhookSecret: TOKEN, headers: {}, settings, receivedAt: now, ...input });

    expect(await accept(message)).toMatchObject({ outcome: 'accepted', dedupeKey: 'msg:7000000000000001', providerEventType: 'wechat.text' });
    expect(await accept(sealed(textMessage('x'), 'wxOTHERACCOUNT'))).toEqual({ outcome: 'rejected', reason: 'invalid_signature' });
    expect(await accept({ ...message, query: { ...message.query, msg_signature: 'f'.repeat(40) } })).toEqual({ outcome: 'rejected', reason: 'invalid_signature' });
    expect(await accept({ ...message, query: { ...message.query, encrypt_type: '' } })).toEqual({ outcome: 'rejected', reason: 'invalid_signature' });
    expect(await accept({ ...message, query: { ...message.query, timestamp: '1700000000' } })).toEqual({ outcome: 'rejected', reason: 'stale_timestamp' });
  });

  it('normalizes text with a 48-hour service window and maps unsubscribe to an opt-out', async () => {
    const [text] = await run(oa, sealed(textMessage('Need Ashwagandha 5% 1 MT')).rawBody, oaSettings);
    const unsubscribe = `<xml><ToUserName>gh_1</ToUserName><FromUserName>oOpenId123</FromUserName><CreateTime>${timestamp}</CreateTime><MsgType>event</MsgType><Event>unsubscribe</Event></xml>`;
    const [consent] = await run(oa, sealed(unsubscribe).rawBody, oaSettings);

    expect(text).toMatchObject({ type: 'comm.message.received', data: { text: 'Need Ashwagandha 5% 1 MT', aiAllowed: false, from: { openId: 'oOpenId123', appId: APP_ID } } });
    expect(text?.data.serviceWindowExpiresAt).toBe(new Date(now.getTime() + 48 * 3600 * 1000).toISOString());
    expect(text?.subject).not.toContain('oOpenId123');
    expect(consent).toMatchObject({ type: 'comm.consent.changed', data: { status: 'opted_out', contactPoint: { channel: 'wechat', appId: APP_ID, openId: 'oOpenId123' } } });
  });
});

describe('WeCom Customer Service adapter and sync', () => {
  const kf = createWecomCustomerServiceAdapter({ environment });
  const kfSettings = { corpId: CORP_ID, encodingAesKeyRef: 'env:CTA_TEST_WECHAT_AES' };
  const callback = `<xml><ToUserName>${CORP_ID}</ToUserName><CreateTime>${timestamp}</CreateTime><MsgType>event</MsgType><Event>kf_msg_or_event</Event><Token>SYNC_TOKEN_1</Token><OpenKfId>wkKF001</OpenKfId></xml>`;

  it('decrypts the URL check echo and turns a callback into a sync request', async () => {
    const echostr = encryptWechatMessage(AES_KEY, 'plain-echo', CORP_ID);
    const check = { timestamp, nonce: 'n1', echostr, msg_signature: wechatSignature(TOKEN, timestamp, 'n1', echostr) };
    expect(await kf.verifySubscription?.({ connection, query: check, verifyToken: TOKEN, settings: kfSettings })).toEqual({ status: 200, body: 'plain-echo' });

    const message = sealed(callback, CORP_ID);
    expect(await kf.acceptWebhook({ connection, webhookSecret: TOKEN, headers: {}, settings: kfSettings, receivedAt: now, ...message })).toMatchObject({ outcome: 'accepted', dedupeKey: 'kf:wkKF001:SYNC_TOKEN_1' });
    expect(await kf.acceptWebhook({ connection, webhookSecret: TOKEN, headers: {}, settings: { ...kfSettings, corpId: 'wwOTHER' }, receivedAt: now, ...message })).toEqual({ outcome: 'rejected', reason: 'invalid_signature' });
    expect((await run(kf, message.rawBody, kfSettings))[0]).toMatchObject({ type: 'integration.sync.requested', data: { openKfId: 'wkKF001', syncToken: 'SYNC_TOKEN_1' } });
  });

  it('pulls a sync page, keeps only customer messages and surfaces API errors', async () => {
    const calls: string[] = [];
    const page: FetchLike = async (url, init) => {
      calls.push(`${url} ${init.body}`);
      return { status: 200, headers: { get: () => null }, text: async () => JSON.stringify({ errcode: 0, errmsg: 'ok', next_cursor: 'C2', has_more: 1, msg_list: [
        { msgid: 'm1', open_kfid: 'wkKF001', external_userid: 'wmEXT1', send_time: 1765090800, origin: 3, msgtype: 'text', text: { content: '询价 黄芪' } },
        { msgid: 'm2', open_kfid: 'wkKF001', send_time: 1765090801, origin: 4, msgtype: 'event' },
      ] }) };
    };
    const result = await fetchWecomKfPage({ accessToken: 'tok', cursor: 'C1', syncToken: 'SYNC_TOKEN_1', openKfId: 'wkKF001', connectionId: connection.connectionId, fetchImpl: page });

    expect(result).toMatchObject({ nextCursor: 'C2', hasMore: true, messageIds: ['m1', 'm2'] });
    expect(result.events).toHaveLength(1);
    expect(result.events[0]).toMatchObject({ data: { messageId: 'm1', text: '询价 黄芪', from: { externalUserId: 'wmEXT1' } } });
    expect(calls[0]).toContain('"cursor":"C1"');

    const failing: FetchLike = async () => ({ status: 200, headers: { get: () => null }, text: async () => JSON.stringify({ errcode: 95007, errmsg: 'invalid msg token' }) });
    await expect(fetchWecomKfPage({ accessToken: 'tok', cursor: undefined, syncToken: 'old', openKfId: 'wkKF001', connectionId: 'c', fetchImpl: failing })).rejects.toThrow('invalid msg token');
  });
});
