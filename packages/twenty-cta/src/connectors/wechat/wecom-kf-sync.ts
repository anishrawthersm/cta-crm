import { createHash } from 'node:crypto';

import type { CanonicalEvent } from '../../contracts/channel-adapter.type.js';
import type { FetchLike } from '../../outbound/email/email-provider.type.js';

type KfMessage = { msgid: string; open_kfid: string; external_userid?: string; send_time: number; origin: number; msgtype: string; text?: { content?: string } };

export type KfSyncPage = { events: CanonicalEvent[]; messageIds: string[]; nextCursor: string | undefined; hasMore: boolean };

export class WecomApiError extends Error {
  constructor(readonly errcode: number, message: string) {
    super(message);
    this.name = 'WecomApiError';
  }
}

// One kf/sync_msg page. The caller stores nextCursor only after the events and dedupe keys commit
// (spec §6.8), and dedupes on msgid because a retried page can repeat messages.
// shortcut: not scheduled by the worker yet; needs a corp secret, an access-token cache and a cursor row per open_kfid.
export const fetchWecomKfPage = async (
  { accessToken, cursor, syncToken, openKfId, connectionId, fetchImpl = fetch as unknown as FetchLike }: { accessToken: string; cursor: string | undefined; syncToken: string | undefined; openKfId: string; connectionId: string; fetchImpl?: FetchLike },
): Promise<KfSyncPage> => {
  const response = await fetchImpl(`https://qyapi.weixin.qq.com/cgi-bin/kf/sync_msg?access_token=${encodeURIComponent(accessToken)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...(cursor === undefined ? {} : { cursor }), ...(syncToken === undefined ? {} : { token: syncToken }), limit: 1000, voice_format: 0, open_kfid: openKfId }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = JSON.parse(await response.text()) as { errcode: number; errmsg: string; next_cursor?: string; has_more?: number; msg_list?: KfMessage[] };

  if (body.errcode !== 0) throw new WecomApiError(body.errcode, body.errmsg);

  const messages = body.msg_list ?? [];
  // origin 3 = sent by the customer; 4 = system events; 5 = sent by a servicer.
  const events: CanonicalEvent[] = messages
    .filter((message) => message.origin === 3)
    .map((message) => ({
      type: 'comm.message.received' as const,
      occurredAt: new Date(),
      providerTime: new Date(message.send_time * 1000),
      subject: `wecom-kf:${createHash('sha256').update(`${connectionId}:${message.external_userid ?? ''}`).digest('hex').slice(0, 32)}`,
      data: {
        channel: 'wechat', provider: 'wecom-customer-service', direction: 'inbound', connectionId, aiAllowed: false,
        messageId: message.msgid, openKfId: message.open_kfid, from: { externalUserId: message.external_userid ?? null }, kind: message.msgtype, text: message.text?.content ?? '',
      },
    }));

  return { events, messageIds: messages.map((message) => message.msgid), nextCursor: body.next_cursor, hasMore: body.has_more === 1 };
};
