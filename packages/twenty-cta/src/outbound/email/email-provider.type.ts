import type { ProviderSubmission } from '../../contracts/channel-adapter.type.js';

export type OutboundEmail = {
  logicalSendId: string;
  from: { address: string; name?: string };
  to: string;
  replyTo?: string;
  subject: string;
  text: string;
  // Already validated header names, e.g. List-Unsubscribe and List-Unsubscribe-Post.
  headers: Record<string, string>;
};

// 'mailbox' senders (Zoho SMTP from info@ or sales@) carry personal and transactional mail only;
// bulk and campaign mail must go through an 'esp' so the mailboxes keep their reputation.
export type EmailProviderKind = 'mailbox' | 'esp';

// INSTRUCTIONS §5.3 EmailProvider. Delivery feedback (bounce, complaint, delivery) arrives through
// the provider's ChannelAdapter webhook and unsubscribes through the preference routes.
export type EmailProvider = {
  key: string;
  kind: EmailProviderKind;
  feedbackAdapterKey: string | undefined;
  send(message: OutboundEmail): Promise<ProviderSubmission>;
};

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}>;

const CONNECT_FAILURE_CODES = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ECONNECTION', 'EDNS']);

// Failing to connect proves the provider never saw the request; anything later might have been accepted.
export const submissionFromNetworkError = (error: unknown): ProviderSubmission => {
  const code = (error as { cause?: { code?: string }; code?: string }).cause?.code ?? (error as { code?: string }).code;

  return code !== undefined && CONNECT_FAILURE_CODES.has(code)
    ? { outcome: 'retryable', providerCode: code }
    : { outcome: 'acceptance_unknown', providerCode: code ?? 'network_error' };
};

export const submissionFromHttpStatus = (status: number, providerCode: string, retryAfter: string | null): ProviderSubmission | undefined => {
  if (status === 429) {
    const seconds = Number(retryAfter);
    return { outcome: 'retryable', providerCode, ...(Number.isFinite(seconds) && seconds > 0 ? { retryAfterSeconds: seconds } : {}) };
  }
  if (status >= 500) {
    return { outcome: 'acceptance_unknown', providerCode };
  }
  if (status >= 400) {
    return { outcome: 'definitively_rejected', providerCode };
  }

  return undefined;
};
