export type ContactPointInput =
  | { channel: 'email'; email: string }
  | { channel: 'sms'; phone: string }
  | { channel: 'whatsapp'; waId: string }
  // Messenger IDs are provider-scoped: a Telegram user ID per bot platform, a WeChat OpenID per account.
  | { channel: 'telegram'; userId: string }
  | { channel: 'wechat'; appId: string; openId: string };

// India is CTA's home market, so bare 10-digit numbers and 0-prefixed trunk numbers get +91.
export const normalizePhoneE164 = (raw: string, defaultCountryCode = '91'): string | undefined => {
  const digits = raw.replace(/[^\d+]/g, '');

  if (digits.startsWith('+')) {
    return /^\+\d{8,15}$/.test(digits) ? digits : undefined;
  }
  if (digits.startsWith('00')) {
    return normalizePhoneE164(`+${digits.slice(2)}`, defaultCountryCode);
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return `+${defaultCountryCode}${digits.slice(1)}`;
  }
  if (digits.length === 10) {
    return `+${defaultCountryCode}${digits}`;
  }

  return /^\d{8,15}$/.test(digits) ? `+${digits}` : undefined;
};

// One key per reachable address, so a STOP on SMS never silences the same number on WhatsApp
// (each channel's consent is separate, spec §7).
export const contactPointKey = (input: ContactPointInput): string | undefined => {
  if (input.channel === 'email') {
    const email = input.email.trim().toLowerCase();
    return email.includes('@') ? `email:${email}` : undefined;
  }
  if (input.channel === 'telegram') {
    return /^\d{1,20}$/.test(input.userId) ? `telegram:${input.userId}` : undefined;
  }
  if (input.channel === 'wechat') {
    return input.appId && input.openId ? `wechat:${input.appId}:${input.openId}` : undefined;
  }

  const phone = normalizePhoneE164(input.channel === 'sms' ? input.phone : `+${input.waId.replace(/^\+/, '')}`);

  return phone === undefined ? undefined : `${input.channel}:${phone}`;
};
