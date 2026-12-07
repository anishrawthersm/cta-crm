import { signAwsRequest, type AwsCredentials } from './aws-sigv4.js';
import { submissionFromHttpStatus, submissionFromNetworkError, type EmailProvider, type FetchLike } from './email-provider.type.js';

export const SES_EVENTS_ADAPTER_KEY = 'ses-events';

export type SesSettings = {
  // ap-south-1 (Mumbai) for CTA; production access must be granted per region.
  region: string;
  credentials: AwsCredentials;
  // Configuration set that publishes bounce, complaint and delivery events to SNS.
  configurationSet: string;
};

// Amazon SES v2 SendEmail. Feedback arrives through the ses-events adapter (SNS over HTTPS).
export const createSesEmailProvider = (settings: SesSettings, fetchImpl: FetchLike = fetch as unknown as FetchLike): EmailProvider => ({
  key: 'ses',
  kind: 'esp',
  feedbackAdapterKey: SES_EVENTS_ADAPTER_KEY,
  send: async (message) => {
    const url = `https://email.${settings.region}.amazonaws.com/v2/email/outbound-emails`;
    const body = JSON.stringify({
      FromEmailAddress: message.from.name === undefined ? message.from.address : `"${message.from.name.replace(/"/g, '')}" <${message.from.address}>`,
      Destination: { ToAddresses: [message.to] },
      ...(message.replyTo === undefined ? {} : { ReplyToAddresses: [message.replyTo] }),
      ConfigurationSetName: settings.configurationSet,
      EmailTags: [{ Name: 'cta_send_id', Value: message.logicalSendId.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 256) }],
      Content: {
        Simple: {
          Subject: { Data: message.subject, Charset: 'UTF-8' },
          Body: { Text: { Data: message.text, Charset: 'UTF-8' } },
          Headers: Object.entries(message.headers).map(([Name, Value]) => ({ Name, Value })),
        },
      },
    });
    let response: Awaited<ReturnType<FetchLike>>;

    try {
      response = await fetchImpl(url, {
        method: 'POST',
        headers: signAwsRequest({ method: 'POST', url, region: settings.region, service: 'ses', body, credentials: settings.credentials, headers: { 'content-type': 'application/json' } }),
        body,
        signal: AbortSignal.timeout(30_000),
      });
    } catch (error) {
      return submissionFromNetworkError(error);
    }

    const text = await response.text();
    let parsed: { MessageId?: string; __type?: string } = {};
    try {
      parsed = JSON.parse(text) as typeof parsed;
    } catch {
      // Status code decides for non-JSON bodies.
    }
    const errorType = parsed.__type ?? response.headers.get('x-amzn-errortype') ?? `http_${response.status}`;
    // SES reports throttling as 400 ThrottlingException / TooManyRequestsException.
    const throttled = /Throttl|TooManyRequests/.test(errorType);

    return submissionFromHttpStatus(throttled ? 429 : response.status, errorType.split(':')[0] ?? errorType, response.headers.get('retry-after')) ??
      (parsed.MessageId === undefined ? { outcome: 'acceptance_unknown', providerCode: 'missing_message_id' } : { outcome: 'provider_accepted', providerMessageId: parsed.MessageId });
  },
});
