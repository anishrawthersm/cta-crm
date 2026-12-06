import { describe, expect, it } from 'vitest';

import { createEventEnvelope, parseEventEnvelope } from '../event-envelope.js';

const validInput = {
  id: '6c1b8f0e-0d6a-4f57-9c8e-3d0b8c3f6a21',
  source: '/cta/connectors/test-channel/7d7e6f0a-1b2c-4d3e-8f90-a1b2c3d4e5f6',
  type: 'comm.message.received' as const,
  time: '2026-12-06T10:00:00.000Z',
  subject: 'conversation:abc',
  tenantid: '11111111-1111-4111-8111-111111111111',
  correlationid: 'corr-1',
  causationid: 'receipt:1',
  data: { text: 'hello' },
};

describe('event envelope', () => {
  it('fills CloudEvents defaults and keeps tenant, correlation and causation', () => {
    const envelope = createEventEnvelope(validInput);

    expect(envelope).toMatchObject({
      specversion: '1.0',
      datacontenttype: 'application/json',
      schemaversion: '1',
      tenantid: validInput.tenantid,
      correlationid: 'corr-1',
      causationid: 'receipt:1',
    });
  });

  it('keeps event, provider and ingestion time separate', () => {
    const envelope = createEventEnvelope({
      ...validInput,
      providertime: '2026-12-06T09:59:59.000Z',
      ingestedtime: '2026-12-06T10:00:02.000Z',
    });

    expect([envelope.time, envelope.providertime, envelope.ingestedtime]).toEqual([
      '2026-12-06T10:00:00.000Z',
      '2026-12-06T09:59:59.000Z',
      '2026-12-06T10:00:02.000Z',
    ]);
  });

  it('rejects unknown event types', () => {
    expect(() =>
      createEventEnvelope({ ...validInput, type: 'crm.unknown' as 'comm.message.received' }),
    ).toThrow();
  });

  it('rejects a missing tenant scope', () => {
    const envelope: Record<string, unknown> = { ...createEventEnvelope(validInput) };
    delete envelope.tenantid;

    expect(() => parseEventEnvelope(envelope)).toThrow();
  });

  it('rejects attributes outside the contract', () => {
    expect(() =>
      parseEventEnvelope({ ...createEventEnvelope(validInput), secretfield: 'x' }),
    ).toThrow();
  });
});
