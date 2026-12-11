import type { ProviderSubmission } from '../../contracts/channel-adapter.type.js';
import { submissionFromHttpStatus, submissionFromNetworkError, type FetchLike } from '../email/email-provider.type.js';

export type MessagingChannel = 'whatsapp' | 'sms';

// A template is required for business-initiated WhatsApp; SMS to India carries a DLT template ID.
export type OutboundMessage = {
  logicalSendId: string;
  to: string;
  text?: string;
  template?: { name: string; language: string; parameters: string[] };
  dltTemplateId?: string;
};

export type MessagingProvider = {
  key: string;
  channel: MessagingChannel;
  send(message: OutboundMessage): Promise<ProviderSubmission>;
};

export const postForSubmission = async (
  fetchImpl: FetchLike,
  url: string,
  init: { headers: Record<string, string>; body: string },
  providerCode: string,
  readMessageId: (body: unknown) => unknown,
): Promise<ProviderSubmission> => {
  let response: Awaited<ReturnType<FetchLike>>;
  try {
    response = await fetchImpl(url, { method: 'POST', headers: init.headers, body: init.body, signal: AbortSignal.timeout(15_000) });
  } catch (error) {
    return submissionFromNetworkError(error);
  }

  const failure = submissionFromHttpStatus(response.status, `${providerCode}_${response.status}`, response.headers.get('retry-after'));
  if (failure !== undefined) return failure;

  try {
    const messageId = readMessageId(JSON.parse(await response.text()) as unknown);
    return typeof messageId === 'string' && messageId !== ''
      ? { outcome: 'provider_accepted', providerMessageId: messageId }
      : { outcome: 'acceptance_unknown', providerCode: `${providerCode}_no_message_id` };
  } catch {
    return { outcome: 'acceptance_unknown', providerCode: `${providerCode}_unreadable_response` };
  }
};

export const defaultFetch: FetchLike = (url, init) => fetch(url, init);
