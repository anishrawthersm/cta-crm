import { describe, expect, it } from 'vitest';

import { createAnthropicMessagesProvider, ANTHROPIC_API_VERSION } from '../providers/anthropic-messages.provider.js';
import { ProviderError } from '../text-model-provider.type.js';

const respond = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status });

const request = { model: 'claude-sonnet-5-5', system: 'sys', userContent: 'hello', maxOutputTokens: 100 };

describe('Anthropic Messages provider', () => {
  it('sends the Messages request and reads text, usage and request ID', async () => {
    let sent: { url: string; init: RequestInit } | undefined;
    const provider = createAnthropicMessagesProvider({
      apiKey: 'test-key',
      baseUrl: 'http://fake-anthropic.local/',
      fetchImplementation: async (url, init) => {
        sent = { url: String(url), init: init ?? {} };
        return new Response(JSON.stringify({ id: 'msg_1', stop_reason: 'end_turn', content: [{ type: 'text', text: '{"a":1}' }], usage: { input_tokens: 12, output_tokens: 5 } }), { status: 200 });
      },
    });

    expect(await provider.generate(request)).toEqual({ text: '{"a":1}', inputTokens: 12, outputTokens: 5, providerRequestId: 'msg_1', stopReason: 'end_turn' });
    expect(sent?.url).toBe('http://fake-anthropic.local/v1/messages');
    expect(sent?.init.headers).toMatchObject({ 'x-api-key': 'test-key', 'anthropic-version': ANTHROPIC_API_VERSION });
    expect(JSON.parse(String(sent?.init.body))).toEqual({ model: 'claude-sonnet-5-5', max_tokens: 100, system: 'sys', messages: [{ role: 'user', content: 'hello' }] });
  });

  it('classifies throttling and overload as transient, bad requests as terminal and refusals as refusals', async () => {
    const kindFor = async (fetchImplementation: typeof fetch) =>
      createAnthropicMessagesProvider({ apiKey: 'k', fetchImplementation }).generate(request).catch((error: ProviderError) => [error.kind, error.code]);

    expect(await kindFor(respond(429, { error: { type: 'rate_limit_error' } }))).toEqual(['transient', 'rate_limit_error']);
    expect(await kindFor(respond(529, { error: { type: 'overloaded_error' } }))).toEqual(['transient', 'overloaded_error']);
    expect(await kindFor(respond(400, { error: { type: 'invalid_request_error' } }))).toEqual(['terminal', 'invalid_request_error']);
    expect(await kindFor(respond(200, { stop_reason: 'refusal', content: [], usage: { input_tokens: 3, output_tokens: 0 } }))).toEqual(['refusal', 'refusal']);
    expect(await kindFor(async () => { throw new TypeError('fetch failed'); })).toEqual(['transient', 'network_error']);
  });
});
