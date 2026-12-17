import { createHash } from 'node:crypto';

import { z } from 'zod';

// Spec R-2.2-1 (CTA form): enquiries from the website form and from partners' systems. Pure
// rules only; lead-submission.service.ts stores the decision and hands the enquiry on.

export type LeadChannel = 'website' | 'api';

export const LEAD_REFUSAL_CODES = [
  'DISABLED',
  'WORKSPACE_NOT_CONFIGURED',
  'UNAUTHORIZED',
  'BODY_TOO_LARGE',
  'UNSUPPORTED_CONTENT_TYPE',
  'INVALID_BODY',
  'ORIGIN_NOT_ALLOWED',
  'SPAM_HONEYPOT',
  'RATE_LIMITED_IP',
  'RATE_LIMITED_EMAIL',
] as const;

export type LeadRefusalCode = (typeof LEAD_REFUSAL_CODES)[number];

// Real visitors never see this field; bots fill every input they find.
export const HONEYPOT_FIELD = 'website';

const text = (max: number) => z.string().trim().max(max).optional().transform((value) => (value === '' ? undefined : value));
const httpUrl = z.string().trim().max(2000).optional().transform((value) => {
  if (value === undefined || value === '') return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : undefined;
  } catch {
    return undefined;
  }
});
const checkbox = z.union([z.boolean(), z.string()]).optional().transform((value) => value === true || (typeof value === 'string' && ['true', 'on', 'yes', '1'].includes(value.trim().toLowerCase())));

const leadBodySchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    company: text(200),
    email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
    phone: text(40),
    country: text(80),
    product: text(200),
    quantity: text(80),
    message: text(5000),
    consent: checkbox,
    consent_text_version: text(80),
    utm_source: text(200),
    utm_medium: text(200),
    utm_campaign: text(200),
    page_url: httpUrl,
    referrer: httpUrl,
    external_id: text(200),
  })
  .refine((body) => body.product !== undefined || body.message !== undefined, { message: 'Give a product or a message', path: ['message'] });

export type LeadAttribution = {
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  pageUrl: string | null;
  referrerUrl: string | null;
};

export type LeadSubmission = {
  channel: LeadChannel;
  name: string;
  company: string | null;
  email: string;
  phone: string | null;
  country: string | null;
  product: string | null;
  quantity: string | null;
  message: string | null;
  externalId: string | null;
  consent: { given: boolean; textVersion: string | null };
  attribution: LeadAttribution;
};

export type ParseLeadResult =
  | { ok: true; submission: LeadSubmission }
  | { ok: false; code: 'UNSUPPORTED_CONTENT_TYPE' | 'INVALID_BODY' | 'SPAM_HONEYPOT'; detail?: string[] };

const readFields = (contentType: string | undefined, rawBody: Buffer): Record<string, unknown> | undefined => {
  const mediaType = (contentType ?? '').split(';')[0]?.trim().toLowerCase();

  if (mediaType === 'application/json') {
    try {
      const parsed: unknown = JSON.parse(rawBody.toString('utf8'));
      return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  if (mediaType === 'application/x-www-form-urlencoded') {
    return Object.fromEntries(new URLSearchParams(rawBody.toString('utf8')).entries());
  }

  return undefined;
};

// Query strings can carry session tokens, so only origin and path are kept; UTM values missing
// from the body are taken from the page address first.
export const mapAttribution = (body: { utm_source?: string; utm_medium?: string; utm_campaign?: string; page_url?: URL; referrer?: URL }): LeadAttribution => {
  const fromPage = (name: string) => body.page_url?.searchParams.get(name)?.trim().slice(0, 200) || null;
  const bare = (url: URL | undefined) => (url === undefined ? null : `${url.origin}${url.pathname}`);

  return {
    utmSource: body.utm_source ?? fromPage('utm_source'),
    utmMedium: body.utm_medium ?? fromPage('utm_medium'),
    utmCampaign: body.utm_campaign ?? fromPage('utm_campaign'),
    pageUrl: bare(body.page_url),
    referrerUrl: bare(body.referrer),
  };
};

export const parseLeadBody = (
  channel: LeadChannel,
  contentType: string | undefined,
  rawBody: Buffer,
  defaultConsentTextVersion?: string,
): ParseLeadResult => {
  const fields = readFields(contentType, rawBody);

  if (fields === undefined) {
    return { ok: false, code: 'UNSUPPORTED_CONTENT_TYPE' };
  }
  const honeypot = fields[HONEYPOT_FIELD];
  if (channel === 'website' && typeof honeypot === 'string' && honeypot.trim() !== '') {
    return { ok: false, code: 'SPAM_HONEYPOT' };
  }

  const parsed = leadBodySchema.safeParse(fields);
  if (!parsed.success) {
    return { ok: false, code: 'INVALID_BODY', detail: parsed.error.issues.map((issue) => `${issue.path.join('.') || 'body'}: ${issue.message}`) };
  }
  const body = parsed.data;

  return {
    ok: true,
    submission: {
      channel,
      name: body.name,
      company: body.company ?? null,
      email: body.email,
      phone: body.phone ?? null,
      country: body.country ?? null,
      product: body.product ?? null,
      quantity: body.quantity ?? null,
      message: body.message ?? null,
      externalId: body.external_id ?? null,
      consent: { given: body.consent, textVersion: body.consent ? (body.consent_text_version ?? defaultConsentTextVersion ?? 'unversioned') : null },
      attribution: mapAttribution(body),
    },
  };
};

// A blank list means no browser origin is checked (server-to-server posts carry none).
export const isOriginAllowed = (origin: string | undefined, referer: string | undefined, allowedOrigins: readonly string[]): boolean => {
  if (allowedOrigins.length === 0) return true;
  let candidate = origin;
  if (candidate === undefined && referer !== undefined) {
    try {
      candidate = new URL(referer).origin;
    } catch {
      candidate = undefined;
    }
  }

  return candidate !== undefined && allowedOrigins.includes(candidate.toLowerCase().replace(/\/+$/, ''));
};

export type LeadRateLimits = { perIpPerHour: number; perEmailPerDay: number };
export const DEFAULT_LEAD_RATE_LIMITS: LeadRateLimits = { perIpPerHour: 5, perEmailPerDay: 3 };

// Counts are earlier submissions in the window, refused ones included, so a flood stays refused.
export const decideRateLimit = (
  counts: { ipLastHour: number | null; emailLastDay: number },
  limits: LeadRateLimits,
): { code: 'RATE_LIMITED_IP' | 'RATE_LIMITED_EMAIL'; retryAfterSeconds: number } | undefined => {
  if (counts.ipLastHour !== null && counts.ipLastHour >= limits.perIpPerHour) {
    return { code: 'RATE_LIMITED_IP', retryAfterSeconds: 3600 };
  }
  if (counts.emailLastDay >= limits.perEmailPerDay) {
    return { code: 'RATE_LIMITED_EMAIL', retryAfterSeconds: 86_400 };
  }

  return undefined;
};

// The same post sent twice (double click, browser retry, partner resend) has the same fingerprint.
export const leadFingerprint = (submission: LeadSubmission): string => {
  const basis =
    submission.externalId !== null
      ? [submission.channel, 'external', submission.externalId]
      : [submission.channel, submission.email, submission.name.toLowerCase(), submission.company?.toLowerCase(), submission.product?.toLowerCase(), submission.quantity?.toLowerCase(), submission.message?.replace(/\s+/g, ' ').toLowerCase()];

  return createHash('sha256').update(JSON.stringify(basis)).digest('hex');
};

// Stored instead of addresses: enough to count and compare, nothing to read back.
export const pseudonymousKey = (workspaceId: string, value: string): string =>
  createHash('sha256').update(`${workspaceId}:${value.trim().toLowerCase()}`).digest('hex').slice(0, 32);

export const clientAddress = (forwardedFor: string | undefined, socketAddress: string | undefined, trustedProxyHops: number): string | undefined => {
  if (trustedProxyHops <= 0 || forwardedFor === undefined) return socketAddress;
  const hops = forwardedFor.split(',').map((hop) => hop.trim()).filter(Boolean);

  // Each trusted proxy appends the address it saw, so the client is that many entries from the end.
  return hops[hops.length - trustedProxyHops] ?? socketAddress;
};
