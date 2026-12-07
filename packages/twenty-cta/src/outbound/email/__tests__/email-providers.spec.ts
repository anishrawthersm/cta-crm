import type { AddressInfo } from 'node:net';

import { SMTPServer } from 'smtp-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { FetchLike, OutboundEmail } from '../email-provider.type.js';
import { createEmailProviderForConnection } from '../email-provider-factory.js';
import { createSesEmailProvider } from '../ses.provider.js';
import { createSmtpEmailProvider } from '../smtp.provider.js';
import { createZeptoMailEmailProvider } from '../zeptomail.provider.js';

const message: OutboundEmail = {
  logicalSendId: 'quote:42:send',
  from: { address: 'info@example.com', name: 'CTA' },
  to: 'buyer@example.com',
  subject: 'Quotation',
  text: 'Please find our offer.',
  headers: { 'List-Unsubscribe': '<https://crm.example.com/u/v1/unsubscribe?t=x>' },
};

type Captured = { url: string; headers: Record<string, string>; body: string };

const fakeFetch = (status: number, body: string, headers: Record<string, string> = {}) => {
  const calls: Captured[] = [];
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({ url, headers: init.headers, body: init.body });
    return { status, headers: { get: (name) => headers[name.toLowerCase()] ?? null }, text: async () => body };
  };
  return { fetchImpl, calls };
};

describe('SMTP provider (local SMTP server, no external mail)', () => {
  const received: string[] = [];
  let server: SMTPServer;
  let port: number;

  beforeAll(async () => {
    server = new SMTPServer({
      authOptional: false,
      disabledCommands: ['STARTTLS'],
      onAuth: (auth, _session, callback) => (auth.password === 'local-test-password' ? callback(null, { user: auth.username }) : callback(new Error('bad'))),
      onRcptTo: (address, _session, callback) => (address.address.endsWith('@reject.example.com') ? callback(Object.assign(new Error('No such user'), { responseCode: 550 })) : callback()),
      onData: (stream, _session, callback) => {
        let data = '';
        stream.on('data', (chunk: Buffer) => (data += chunk.toString()));
        stream.on('end', () => {
          received.push(data);
          callback();
        });
      },
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.server.address() as AddressInfo).port;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  const provider = (password = 'local-test-password') =>
    createSmtpEmailProvider({ host: '127.0.0.1', port, secure: false, username: 'info@example.com', password, allowInsecure: true });

  it('submits with the headers and records SMTP acceptance only', async () => {
    const result = await provider().send(message);

    expect(result.outcome).toBe('provider_accepted');
    expect(received[0]).toMatch(/x-cta-send-id: quote:42:send/i);
    expect(received[0]).toContain('List-Unsubscribe: <https://crm.example.com/u/v1/unsubscribe?t=x>');
  });

  it('maps a 5xx recipient refusal and an auth failure to definite rejections', async () => {
    expect(await provider().send({ ...message, to: 'nobody@reject.example.com' })).toMatchObject({ outcome: 'definitively_rejected' });
    expect(await provider('wrong').send(message)).toMatchObject({ outcome: 'definitively_rejected', providerCode: 'smtp_auth_failed' });
  });

  it('treats a refused connection as retryable', async () => {
    const closed = createSmtpEmailProvider({ host: '127.0.0.1', port: 1, secure: false, username: 'u', password: 'p', allowInsecure: true });
    expect(await closed.send(message)).toMatchObject({ outcome: 'retryable' });
  });
});

describe('ZeptoMail provider', () => {
  it('posts the documented payload with the send-mail token', async () => {
    const { fetchImpl, calls } = fakeFetch(201, JSON.stringify({ request_id: 'req-1', data: [{ code: 'EM_104' }] }));
    const result = await createZeptoMailEmailProvider({ apiHost: 'api.zeptomail.in', sendMailToken: 'token-value' }, fetchImpl).send(message);

    expect(result).toEqual({ outcome: 'provider_accepted', providerMessageId: 'req-1' });
    expect(calls[0]?.url).toBe('https://api.zeptomail.in/v1.1/email');
    expect(calls[0]?.headers.authorization).toBe('Zoho-enczapikey token-value');
    expect(JSON.parse(calls[0]?.body ?? '{}')).toMatchObject({ to: [{ email_address: { address: 'buyer@example.com' } }], client_reference: 'quote:42:send', mime_headers: message.headers });
  });

  it('maps 429 to retryable with Retry-After, 4xx to rejected and 5xx to unknown', async () => {
    const send = (status: number, headers: Record<string, string> = {}) =>
      createZeptoMailEmailProvider({ apiHost: 'api.zeptomail.in', sendMailToken: 't' }, fakeFetch(status, JSON.stringify({ error: { code: 'TM_3201' } }), headers).fetchImpl).send(message);

    expect(await send(429, { 'retry-after': '30' })).toEqual({ outcome: 'retryable', providerCode: 'TM_3201', retryAfterSeconds: 30 });
    expect(await send(400)).toEqual({ outcome: 'definitively_rejected', providerCode: 'TM_3201' });
    expect(await send(503)).toEqual({ outcome: 'acceptance_unknown', providerCode: 'TM_3201' });
  });
});

describe('SES provider', () => {
  const settings = { region: 'ap-south-1', configurationSet: 'cta-transactional', credentials: { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'secret-example' } };

  it('signs a SendEmail v2 request with headers and the configuration set', async () => {
    const { fetchImpl, calls } = fakeFetch(200, JSON.stringify({ MessageId: 'ses-1' }));
    const result = await createSesEmailProvider(settings, fetchImpl).send(message);
    const body = JSON.parse(calls[0]?.body ?? '{}');

    expect(result).toEqual({ outcome: 'provider_accepted', providerMessageId: 'ses-1' });
    expect(calls[0]?.url).toBe('https://email.ap-south-1.amazonaws.com/v2/email/outbound-emails');
    expect(calls[0]?.headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/\d{8}\/ap-south-1\/ses\/aws4_request/);
    expect(body).toMatchObject({ ConfigurationSetName: 'cta-transactional', Destination: { ToAddresses: ['buyer@example.com'] } });
    expect(body.Content.Simple.Headers).toEqual([{ Name: 'List-Unsubscribe', Value: message.headers['List-Unsubscribe'] }]);
  });

  it('treats throttling as retryable and other 400s as rejected', async () => {
    const send = (type: string) => createSesEmailProvider(settings, fakeFetch(400, JSON.stringify({ __type: type })).fetchImpl).send(message);

    expect(await send('TooManyRequestsException')).toMatchObject({ outcome: 'retryable' });
    expect(await send('MessageRejected')).toEqual({ outcome: 'definitively_rejected', providerCode: 'MessageRejected' });
  });
});

describe('provider factory', () => {
  it('resolves secrets from the credential reference only', () => {
    expect(() => createEmailProviderForConnection({ adapterKey: 'email-zeptomail', credentialRef: 'env:CTA_ZEPTO', settings: { apiHost: 'api.zeptomail.in' } }, {})).toThrow(/CTA_ZEPTO/);
    expect(createEmailProviderForConnection({ adapterKey: 'email-zeptomail', credentialRef: 'env:CTA_ZEPTO', settings: { apiHost: 'api.zeptomail.in' } }, { CTA_ZEPTO: 'x' }).kind).toBe('esp');
    expect(createEmailProviderForConnection({ adapterKey: 'email-smtp', credentialRef: 'env:CTA_SMTP', settings: { smtpHost: 'smtp.zoho.in', username: 'info@example.com' } }, { CTA_SMTP: 'x' }).kind).toBe('mailbox');
  });
});
