export const WHATSAPP_CONNECTION_PROVIDER_NAME = 'cta-whatsapp';

export type WhatsappSettings = {
  phoneNumberId: string;
  appSecret: string;
  verifyToken: string;
  isLiveSendEnabled: boolean;
  testRecipientDigits: string[];
  openingTemplate: { name: string; language: string } | undefined;
  graphUrl: string;
};

export const toDigits = (value: string | null | undefined): string => (value ?? '').replace(/\D/g, '');

export const readWhatsappSettings = (environment: Record<string, string | undefined> = process.env): WhatsappSettings => {
  const templateName = environment.CTA_WHATSAPP_OPENING_TEMPLATE?.trim();

  return {
    phoneNumberId: environment.CTA_WHATSAPP_PHONE_NUMBER_ID?.trim() ?? '',
    appSecret: environment.CTA_WHATSAPP_APP_SECRET?.trim() ?? '',
    verifyToken: environment.CTA_WHATSAPP_VERIFY_TOKEN?.trim() ?? '',
    isLiveSendEnabled: environment.CTA_WHATSAPP_LIVE_SEND_ENABLED?.trim().toLowerCase() === 'true',
    testRecipientDigits: (environment.CTA_WHATSAPP_TEST_RECIPIENTS ?? '').split(',').map(toDigits).filter((digits) => digits !== ''),
    openingTemplate: templateName ? { name: templateName, language: environment.CTA_WHATSAPP_OPENING_TEMPLATE_LANGUAGE?.trim() || 'en' } : undefined,
    graphUrl: (environment.CTA_WHATSAPP_GRAPH_URL?.trim() || 'https://graph.facebook.com/v24.0').replace(/\/+$/, ''),
  };
};

export const phoneNumberClaimKey = (phoneNumberId: string): string => `whatsapp:phone:${phoneNumberId}`;
