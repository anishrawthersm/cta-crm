import { describe, expect, it } from 'vitest';

import { createProblemDetails } from '../problem-details.js';

describe('problem details', () => {
  it('builds RFC 9457 bodies with a stable code and correlation reference', () => {
    expect(createProblemDetails('IDEMPOTENCY_KEY_CONFLICT', 'corr-9')).toEqual({
      type: 'urn:cta:problem:idempotency_key_conflict',
      title: 'Idempotency key reused with a different request',
      status: 409,
      code: 'IDEMPOTENCY_KEY_CONFLICT',
      correlationId: 'corr-9',
    });
  });

  it('includes detail only when given', () => {
    expect(createProblemDetails('NOT_FOUND', 'corr-1', 'No route')).toMatchObject({
      status: 404,
      detail: 'No route',
    });
  });
});
