import { describe, expect, it } from 'vitest';

import { createLogger, REDACTED } from '../logger.js';

describe('operator logger', () => {
  it('writes one JSON line with service, level and bindings', () => {
    const lines: string[] = [];
    const logger = createLogger({ service: 'cta-test', write: (line) => lines.push(line) });

    logger.child({ correlationId: 'corr-1' }).info('Receipt persisted', { receiptId: 'r-1' });

    expect(JSON.parse(lines[0] as string)).toMatchObject({
      level: 'info',
      service: 'cta-test',
      message: 'Receipt persisted',
      correlationId: 'corr-1',
      receiptId: 'r-1',
    });
  });

  it('redacts secrets, tokens, signatures and payloads at any depth', () => {
    const lines: string[] = [];
    const logger = createLogger({ service: 'cta-test', write: (line) => lines.push(line) });

    logger.warn('Webhook rejected', {
      webhookSecret: 'shh',
      headers: { authorization: 'Bearer abc', 'x-cta-test-signature': 'v1=abc' },
      rawBody: 'customer text',
      nested: [{ apiKey: 'k' }],
    });

    const entry = JSON.parse(lines[0] as string);

    expect(entry.webhookSecret).toBe(REDACTED);
    expect(entry.headers.authorization).toBe(REDACTED);
    expect(entry.headers['x-cta-test-signature']).toBe(REDACTED);
    expect(entry.rawBody).toBe(REDACTED);
    expect(entry.nested[0].apiKey).toBe(REDACTED);
  });

  it('drops entries below the minimum level and serializes errors safely', () => {
    const lines: string[] = [];
    const logger = createLogger({
      service: 'cta-test',
      minimumLevel: 'warn',
      write: (line) => lines.push(line),
    });

    logger.info('ignored');
    logger.error('failed', { error: new Error('boom') });

    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] as string).error).toEqual({ name: 'Error', message: 'boom' });
  });
});
