// RFC 9457 problem details with stable machine-readable codes (spec §12.2).
export const PROBLEM_CODES = {
  NOT_FOUND: { status: 404, title: 'Resource not found' },
  CONNECTION_NOT_FOUND: { status: 404, title: 'Connection not found' },
  METHOD_NOT_ALLOWED: { status: 405, title: 'Method not allowed' },
  PAYLOAD_TOO_LARGE: { status: 413, title: 'Payload too large' },
  WEBHOOK_REJECTED: { status: 401, title: 'Webhook verification failed' },
  CONNECTION_PAUSED: { status: 503, title: 'Connection intake is paused' },
  IDEMPOTENCY_KEY_CONFLICT: {
    status: 409,
    title: 'Idempotency key reused with a different request',
  },
  NOT_READY: { status: 503, title: 'Service not ready' },
  INTERNAL_ERROR: { status: 500, title: 'Internal error' },
} as const;

export type ProblemCode = keyof typeof PROBLEM_CODES;

export type ProblemDetails = {
  type: string;
  title: string;
  status: number;
  code: ProblemCode;
  detail?: string;
  correlationId: string;
};

export const PROBLEM_CONTENT_TYPE = 'application/problem+json';

export const createProblemDetails = (
  code: ProblemCode,
  correlationId: string,
  detail?: string,
): ProblemDetails => ({
  type: `urn:cta:problem:${code.toLowerCase()}`,
  title: PROBLEM_CODES[code].title,
  status: PROBLEM_CODES[code].status,
  code,
  ...(detail === undefined ? {} : { detail }),
  correlationId,
});
