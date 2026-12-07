import type { ProviderSubmission } from '../../contracts/channel-adapter.type.js';
import { submissionFromNetworkError, type FetchLike } from '../../outbound/email/email-provider.type.js';

export type TelegramSendInput = {
  chatId: string;
  text: string;
  businessConnectionId?: string;
  topicId?: string;
};

// Bot API sendMessage. Telegram returns 429 with parameters.retry_after when rate limited (spec §6.7).
// shortcut: not called by any dispatcher yet; wire it into the send path with eligibility checks when a bot exists.
export const sendTelegramMessage = async (botToken: string, input: TelegramSendInput, fetchImpl: FetchLike = fetch as unknown as FetchLike): Promise<ProviderSubmission> => {
  let response: Awaited<ReturnType<FetchLike>>;

  try {
    response = await fetchImpl(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        chat_id: input.chatId,
        text: input.text,
        ...(input.businessConnectionId === undefined ? {} : { business_connection_id: input.businessConnectionId }),
        ...(input.topicId === undefined ? {} : { message_thread_id: Number(input.topicId) }),
      }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    return submissionFromNetworkError(error);
  }

  let body: { ok?: boolean; result?: { message_id?: number }; error_code?: number; description?: string; parameters?: { retry_after?: number } } = {};
  try {
    body = JSON.parse(await response.text()) as typeof body;
  } catch {
    // Status code decides.
  }

  if (body.ok === true && body.result?.message_id !== undefined) return { outcome: 'provider_accepted', providerMessageId: String(body.result.message_id) };
  if (response.status === 429) return { outcome: 'retryable', providerCode: 'telegram_429', ...(body.parameters?.retry_after === undefined ? {} : { retryAfterSeconds: body.parameters.retry_after }) };
  if (response.status >= 500) return { outcome: 'acceptance_unknown', providerCode: `telegram_${response.status}` };

  return { outcome: 'definitively_rejected', providerCode: `telegram_${body.error_code ?? response.status}` };
};

// Business bots may reply only while the connection is enabled with reply rights and within the window.
export const telegramBusinessReplyAllowed = (
  connection: { isEnabled: boolean; canReply: boolean } | undefined,
  replyWindowExpiresAt: string | undefined,
  now: Date = new Date(),
): { allowed: boolean; reason: string } => {
  if (connection === undefined || !connection.isEnabled) return { allowed: false, reason: 'business_connection_disabled' };
  if (!connection.canReply) return { allowed: false, reason: 'no_reply_right' };
  if (replyWindowExpiresAt === undefined || new Date(replyWindowExpiresAt) <= now) return { allowed: false, reason: 'reply_window_closed' };

  return { allowed: true, reason: 'within_window' };
};
