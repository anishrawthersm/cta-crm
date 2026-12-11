import { submissionFromHttpStatus, submissionFromNetworkError, type EmailProvider, type FetchLike } from './email-provider.type.js';

export type ZeptoMailSettings = {
  // api.zeptomail.in for India data-centre accounts, api.zeptomail.com otherwise.
  apiHost: string;
  sendMailToken: string;
  // Optional ZeptoMail bounce address configured on the Mail Agent.
  bounceAddress?: string;
};

// ZeptoMail transactional email API (v1.1). Sandbox-unverified until a Mail Agent exists.
export const createZeptoMailEmailProvider = (settings: ZeptoMailSettings, fetchImpl: FetchLike = fetch as unknown as FetchLike): EmailProvider => ({
  key: 'zeptomail',
  kind: 'esp',
  feedbackAdapterKey: undefined,
  send: async (message) => {
    let response: Awaited<ReturnType<FetchLike>>;

    try {
      response = await fetchImpl(`https://${settings.apiHost}/v1.1/email`, {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json', authorization: `Zoho-enczapikey ${settings.sendMailToken}` },
        body: JSON.stringify({
          from: { address: message.from.address, ...(message.from.name === undefined ? {} : { name: message.from.name }) },
          to: [{ email_address: { address: message.to } }],
          ...(message.replyTo === undefined ? {} : { reply_to: [{ address: message.replyTo }] }),
          ...(settings.bounceAddress === undefined ? {} : { bounce_address: settings.bounceAddress }),
          subject: message.subject,
          textbody: message.text,
          client_reference: message.logicalSendId,
          mime_headers: message.headers,
        }),
        signal: AbortSignal.timeout(30_000),
      });
    } catch (error) {
      return submissionFromNetworkError(error);
    }

    const body = await response.text();
    let parsed: { request_id?: string; error?: { code?: string } } = {};
    try {
      parsed = JSON.parse(body) as typeof parsed;
    } catch {
      // Non-JSON bodies only come with failures; the status code decides.
    }

    return submissionFromHttpStatus(response.status, parsed.error?.code ?? `http_${response.status}`, response.headers.get('retry-after')) ??
      (parsed.request_id === undefined
        ? { outcome: 'acceptance_unknown', providerCode: 'missing_request_id' }
        : { outcome: 'provider_accepted', providerMessageId: parsed.request_id });
  },
});
