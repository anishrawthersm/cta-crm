import { describe, expect, it } from 'vitest';

import { contactPointKey, normalizePhoneE164 } from '../contact-point-key.js';

describe('contact point keys', () => {
  it('normalizes Indian and international phone numbers to E.164', () => {
    expect(normalizePhoneE164('98000 00000')).toBe('+919800000000');
    expect(normalizePhoneE164('09800000000')).toBe('+919800000000');
    expect(normalizePhoneE164('+49 151 0000 0000')).toBe('+4915100000000');
    expect(normalizePhoneE164('0049 151 00000000')).toBe('+4915100000000');
    expect(normalizePhoneE164('12')).toBeUndefined();
  });

  it('keeps channels apart so one channel\'s opt-out does not cover another', () => {
    expect(contactPointKey({ channel: 'sms', phone: '+4915100000000' })).toBe('sms:+4915100000000');
    expect(contactPointKey({ channel: 'whatsapp', waId: '4915100000000' })).toBe('whatsapp:+4915100000000');
    expect(contactPointKey({ channel: 'email', email: ' Lena@Example.com ' })).toBe('email:lena@example.com');
    expect(contactPointKey({ channel: 'email', email: 'not-an-address' })).toBeUndefined();
  });
});
