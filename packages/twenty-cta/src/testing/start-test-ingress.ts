import type { AddressInfo } from 'node:net';

import type { Pool } from 'pg';

import type { AiGateway } from '../ai/ai-gateway.js';
import type { PayloadCipher } from '../platform/crypto/payload-cipher.js';

import { createDefaultAdapterRegistry } from '../connectors/default-adapter-registry.js';
import { createIngressServer } from '../ingress/create-ingress-server.js';
import { createSilentLogger } from './silent-logger.js';

export type TestIngress = { baseUrl: string; close: () => Promise<void> };

export const startTestIngress = async (
  pool: Pool,
  environment: Record<string, string | undefined>,
  maxWebhookBytes?: number,
  payloadCipher?: PayloadCipher,
  aiGateway?: AiGateway,
): Promise<TestIngress> => {
  const server = createIngressServer({
    pool,
    adapterRegistry: createDefaultAdapterRegistry(),
    logger: createSilentLogger(),
    environment,
    ...(maxWebhookBytes === undefined ? {} : { maxWebhookBytes }),
    payloadCipher,
    aiGateway,
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
};
