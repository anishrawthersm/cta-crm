import { describe, expect, it } from 'vitest';

import {
  clientAddress,
  decideRateLimit,
  DEFAULT_LEAD_RATE_LIMITS,
  isOriginAllowed,
  leadFingerprint,
  mapAttribution,
  parseLeadBody,
  pseudonymousKey,
  type LeadSubmission,
} from '../web-enquiry.js';

const json = (body: unknown) => Buffer.from(JSON.stringify(body));
const FORM = {
  name: 'Mira Example',
  company: 'Example Foods GmbH',
  email: ' Buyer@Example.test ',
  country: 'Germany',
  product: 'Ashwagandha extract 5%',
  quantity: '500 kg',
  message: 'Please quote CIF Hamburg.',
};

const parsed = (body: unknown, channel: 'website' | 'api' = 'website'): LeadSubmission => {
  const result = parseLeadBody(channel, 'application/json', json(body), 'form-text-v1');
  if (!result.ok) throw new Error(result.code);
  return result.submission;
};

describe('parseLeadBody', () => {
  it('reads a JSON form post and normalises the address', () => {
    expect(parsed(FORM)).toMatchObject({ channel: 'website', name: 'Mira Example', email: 'buyer@example.test', product: 'Ashwagandha extract 5%', phone: null, consent: { given: false, textVersion: null } });
  });

  it('reads an urlencoded post with a ticked consent box and falls back to the configured text version', () => {
    const body = Buffer.from(new URLSearchParams({ ...FORM, consent: 'on' }).toString());
    const result = parseLeadBody('website', 'application/x-www-form-urlencoded; charset=utf-8', body, 'form-text-v1');
    expect(result).toMatchObject({ ok: true, submission: { consent: { given: true, textVersion: 'form-text-v1' } } });
  });

  it('keeps the consent text version the form sent', () => {
    expect(parsed({ ...FORM, consent: true, consent_text_version: 'v2' }).consent).toEqual({ given: true, textVersion: 'v2' });
  });

  it('refuses a filled honeypot before anything else, but only on the website path', () => {
    expect(parseLeadBody('website', 'application/json', json({ website: 'http://spam.test' }))).toEqual({ ok: false, code: 'SPAM_HONEYPOT' });
    expect(parseLeadBody('api', 'application/json', json({ ...FORM, website: 'https://example.test' })).ok).toBe(true);
  });

  it('refuses missing or malformed fields with the field names', () => {
    const result = parseLeadBody('website', 'application/json', json({ name: 'X', email: 'not-an-address' }));
    expect(result.ok).toBe(false);
    expect(result.ok ? [] : result.detail).toEqual(expect.arrayContaining([expect.stringMatching(/^email:/), expect.stringMatching(/^message:/)]));
    expect(parseLeadBody('website', 'application/json', Buffer.from('{not json'))).toMatchObject({ ok: false, code: 'INVALID_BODY' });
    expect(parseLeadBody('website', 'application/json', json({ ...FORM, message: 'x'.repeat(5001) }))).toMatchObject({ ok: false, code: 'INVALID_BODY' });
  });

  it('refuses content types other than JSON and urlencoded', () => {
    expect(parseLeadBody('website', 'multipart/form-data; boundary=x', Buffer.from(''))).toEqual({ ok: false, code: 'UNSUPPORTED_CONTENT_TYPE' });
    expect(parseLeadBody('website', undefined, json(FORM))).toEqual({ ok: false, code: 'UNSUPPORTED_CONTENT_TYPE' });
  });
});

describe('mapAttribution', () => {
  it('keeps UTM fields from the body and strips query strings from page and referrer', () => {
    expect(mapAttribution({ utm_source: 'newsletter', page_url: new URL('https://www.example.test/extracts/ashwagandha?utm_source=ads&session=abc#form'), referrer: new URL('https://search.example.test/results?q=ashwagandha') })).toEqual({
      utmSource: 'newsletter',
      utmMedium: null,
      utmCampaign: null,
      pageUrl: 'https://www.example.test/extracts/ashwagandha',
      referrerUrl: 'https://search.example.test/results',
    });
  });

  it('takes missing UTM values from the page address', () => {
    expect(parsed({ ...FORM, page_url: 'https://www.example.test/contact?utm_source=expo&utm_medium=qr&utm_campaign=biofach-2027' }).attribution).toEqual({
      utmSource: 'expo',
      utmMedium: 'qr',
      utmCampaign: 'biofach-2027',
      pageUrl: 'https://www.example.test/contact',
      referrerUrl: null,
    });
  });

  it('drops page addresses that are not http or https', () => {
    expect(parsed({ ...FORM, page_url: 'javascript:alert(1)', referrer: 'not a url' }).attribution).toMatchObject({ pageUrl: null, referrerUrl: null });
  });
});

describe('isOriginAllowed', () => {
  const allowed = ['https://www.example.test'];
  it('allows anything when no list is set', () => expect(isOriginAllowed(undefined, undefined, [])).toBe(true));
  it('matches the Origin header, or the Referer origin when Origin is missing', () => {
    expect(isOriginAllowed('https://www.example.test', undefined, allowed)).toBe(true);
    expect(isOriginAllowed(undefined, 'https://www.example.test/contact', allowed)).toBe(true);
    expect(isOriginAllowed('https://evil.test', 'https://www.example.test/contact', allowed)).toBe(false);
    expect(isOriginAllowed(undefined, undefined, allowed)).toBe(false);
  });
});

describe('decideRateLimit', () => {
  it('lets the first submissions through and refuses past each limit with how long to wait', () => {
    expect(decideRateLimit({ ipLastHour: 4, emailLastDay: 2 }, DEFAULT_LEAD_RATE_LIMITS)).toBeUndefined();
    expect(decideRateLimit({ ipLastHour: 5, emailLastDay: 0 }, DEFAULT_LEAD_RATE_LIMITS)).toEqual({ code: 'RATE_LIMITED_IP', retryAfterSeconds: 3600 });
    expect(decideRateLimit({ ipLastHour: 0, emailLastDay: 3 }, DEFAULT_LEAD_RATE_LIMITS)).toEqual({ code: 'RATE_LIMITED_EMAIL', retryAfterSeconds: 86_400 });
  });

  it('skips the address limit when there is no address (partner API)', () => {
    expect(decideRateLimit({ ipLastHour: null, emailLastDay: 0 }, DEFAULT_LEAD_RATE_LIMITS)).toBeUndefined();
  });
});

describe('leadFingerprint', () => {
  it('is the same for a repeated post, ignoring case and spacing, and differs for another request', () => {
    const first = parsed(FORM);
    expect(leadFingerprint(parsed({ ...FORM, message: 'please  quote CIF   Hamburg.' }))).toBe(leadFingerprint(first));
    expect(leadFingerprint(parsed({ ...FORM, quantity: '1 MT' }))).not.toBe(leadFingerprint(first));
    expect(leadFingerprint(parsed(FORM, 'api'))).not.toBe(leadFingerprint(first));
  });

  it('uses the partner reference when one is given', () => {
    expect(leadFingerprint(parsed({ ...FORM, external_id: 'P-1' }, 'api'))).toBe(leadFingerprint(parsed({ ...FORM, quantity: '2 MT', external_id: 'P-1' }, 'api')));
  });
});

describe('pseudonymousKey and clientAddress', () => {
  it('hashes per workspace', () => {
    expect(pseudonymousKey('w1', 'Buyer@Example.test')).toBe(pseudonymousKey('w1', 'buyer@example.test'));
    expect(pseudonymousKey('w1', '203.0.113.9')).not.toBe(pseudonymousKey('w2', '203.0.113.9'));
  });

  it('trusts X-Forwarded-For only as far as the configured proxies', () => {
    expect(clientAddress('198.51.100.1, 203.0.113.9', '10.0.0.2', 0)).toBe('10.0.0.2');
    expect(clientAddress('198.51.100.1, 203.0.113.9', '10.0.0.2', 1)).toBe('203.0.113.9');
    expect(clientAddress(undefined, '10.0.0.2', 1)).toBe('10.0.0.2');
  });
});
