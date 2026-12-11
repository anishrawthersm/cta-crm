import { ProviderError, type TextModelProvider } from '../text-model-provider.type.js';

export const ANTHROPIC_API_VERSION = '2023-06-01';

type AnthropicResponse = {
  id?: string;
  stop_reason?: string;
  content?: { type: string; text?: string }[];
  usage?: { input_tokens?: number; output_tokens?: number };
  error?: { type?: string; message?: string };
};

export type AnthropicProviderOptions = {
  apiKey: string;
  baseUrl?: string;
  fetchImplementation?: typeof fetch;
  timeoutMs?: number;
};

// Anthropic Messages API reference adapter (spec §8.2). Only status and error type leave this
// function in errors; prompts and outputs are never logged here.
export const createAnthropicMessagesProvider = ({
  apiKey,
  baseUrl = 'https://api.anthropic.com',
  fetchImplementation = fetch,
  timeoutMs = 60_000,
}: AnthropicProviderOptions): TextModelProvider => ({
  providerKey: 'anthropic',
  generate: async ({ model, system, userContent, maxOutputTokens, attachments = [] }) => {
    let response: Response;

    try {
      response = await fetchImplementation(`${baseUrl.replace(/\/+$/, '')}/v1/messages`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': ANTHROPIC_API_VERSION,
        },
        body: JSON.stringify({
          model,
          max_tokens: maxOutputTokens,
          system,
          messages: [{
            role: 'user',
            content: attachments.length === 0
              ? userContent
              : [
                  ...attachments.map((attachment) => ({
                    type: attachment.mediaType === 'application/pdf' ? 'document' : 'image',
                    source: { type: 'base64', media_type: attachment.mediaType, data: attachment.dataBase64 },
                  })),
                  { type: 'text', text: userContent },
                ],
          }],
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new ProviderError('transient', 'network_error', error instanceof Error ? error.name : 'network error');
    }

    const body = (await response.json().catch(() => ({}))) as AnthropicResponse;

    if (!response.ok) {
      const code = body.error?.type ?? `http_${response.status}`;
      const transient = response.status === 429 || response.status === 529 || response.status >= 500;

      throw new ProviderError(transient ? 'transient' : 'terminal', code, `Anthropic answered ${response.status} (${code})`);
    }

    const usage = { inputTokens: body.usage?.input_tokens ?? 0, outputTokens: body.usage?.output_tokens ?? 0 };

    if (body.stop_reason === 'refusal') {
      throw new ProviderError('refusal', 'refusal', 'The model declined the request', usage);
    }

    return {
      text: (body.content ?? []).filter((block) => block.type === 'text').map((block) => block.text ?? '').join(''),
      ...usage,
      providerRequestId: body.id,
      stopReason: body.stop_reason,
    };
  },
});
