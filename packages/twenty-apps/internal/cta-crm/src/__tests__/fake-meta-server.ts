import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';

export type FakeMetaRequest = { method: string; path: string; body: string };

const readBody = async (request: IncomingMessage) => {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('latin1');
};

// Stands in for graph.facebook.com, so no test can reach a real phone.
export const startFakeMetaServer = async (phoneNumberId: string) => {
  const requests: FakeMetaRequest[] = [];
  let origin = '';

  const server = createServer(async (request, response) => {
    const { pathname } = new URL(request.url ?? '/', 'http://localhost');
    requests.push({ method: request.method ?? '', path: pathname, body: await readBody(request) });
    const reply = (status: number, body: unknown) => response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));

    if (request.headers.authorization !== 'Bearer fake-token') return reply(401, { error: { code: 190, message: 'Invalid token' } });
    if (pathname === '/download') return response.writeHead(200, { 'content-type': 'application/pdf' }).end('%PDF-1.4 fake');
    if (pathname === `/${phoneNumberId}`) return reply(200, { display_phone_number: '+91 48 0000 0000', verified_name: 'CTA Test' });
    if (pathname === `/${phoneNumberId}/media`) return reply(200, { id: 'uploaded-media' });
    if (pathname === `/${phoneNumberId}/messages`) return reply(200, { messages: [{ id: `wamid.sent.${phoneNumberId}.${requests.length}` }] });
    return reply(200, { url: `${origin}/download` });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    origin,
    requests,
    sentBodies: () => requests.filter(({ path, body }) => path.endsWith('/messages') && !body.includes('"status":"read"')).map(({ body }) => JSON.parse(body)),
    stop: () => new Promise((resolve) => server.close(resolve)),
  };
};
