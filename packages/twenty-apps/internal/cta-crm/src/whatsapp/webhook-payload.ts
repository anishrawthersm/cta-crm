type MediaContent = { id?: string; mime_type?: string; filename?: string; caption?: string };

export type WebhookMessage = {
  id: string;
  timestamp: string;
  type: string;
  from?: string;
  from_user_id?: string;
  to?: string;
  to_user_id?: string;
  text?: { body?: string };
  button?: { text?: string };
  interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } };
  reaction?: { emoji?: string };
  location?: { latitude?: number; longitude?: number; name?: string; address?: string };
  contacts?: { name?: { formatted_name?: string }; phones?: { phone?: string }[] }[];
  system?: { body?: string };
  image?: MediaContent;
  video?: MediaContent;
  audio?: MediaContent;
  document?: MediaContent;
  sticker?: MediaContent;
};

export type WebhookStatus = {
  id: string;
  status: string;
  recipient_id?: string;
  recipient_user_id?: string;
  errors?: { code?: number; title?: string; message?: string; error_data?: { details?: string } }[];
};

export type WebhookValue = {
  metadata?: { phone_number_id?: string };
  contacts?: { wa_id?: string; user_id?: string; profile?: { name?: string } }[];
  messages?: WebhookMessage[];
  // Sent from the WhatsApp Business phone app when the number is shared with it.
  message_echoes?: WebhookMessage[];
  statuses?: WebhookStatus[];
};

export type WebhookPayload = { object?: string; entry?: { changes?: { field?: string; value?: WebhookValue }[] }[] };

export type MediaReference = { id: string; filename: string };

const MEDIA_TYPES = ['image', 'video', 'audio', 'document', 'sticker'] as const;
const EXTENSIONS: Record<string, string> = { jpeg: 'jpg', mpeg: 'mp3', plain: 'txt', '3gpp': '3gp' };

export const valuesFor = (payload: WebhookPayload, phoneNumberId: string): WebhookValue[] =>
  (payload.entry ?? [])
    .flatMap((entry) => entry.changes ?? [])
    .flatMap(({ value }) => (value?.metadata?.phone_number_id === phoneNumberId ? [value] : []));

export const mediaOf = (message: WebhookMessage): MediaReference | undefined => {
  for (const type of MEDIA_TYPES) {
    const media = message[type];
    if (media?.id === undefined) continue;
    const subtype = media.mime_type?.split(';')[0]?.split('/')[1] ?? 'bin';
    return { id: media.id, filename: (media.filename || `whatsapp-${type}.${EXTENSIONS[subtype] ?? subtype}`).slice(-255) };
  }
  return undefined;
};

export const textOf = (message: WebhookMessage): string => {
  const { text, button, interactive, reaction, location, contacts, system } = message;
  const written = text?.body ?? button?.text ?? interactive?.button_reply?.title ?? interactive?.list_reply?.title ?? system?.body;
  if (written !== undefined) return written;
  if (reaction !== undefined) return reaction.emoji ? `Reacted with ${reaction.emoji}` : 'Removed a reaction';
  if (location !== undefined) {
    return ['Location:', location.name, location.address, `https://maps.google.com/?q=${location.latitude},${location.longitude}`].filter(Boolean).join(' ');
  }
  if (contacts !== undefined) {
    return contacts.map((contact) => `Contact: ${[contact.name?.formatted_name, ...(contact.phones ?? []).map(({ phone }) => phone)].filter(Boolean).join(', ')}`).join('\n');
  }

  const media = MEDIA_TYPES.find((type) => message[type] !== undefined);
  return media === undefined ? `[WhatsApp sent a "${message.type}" message that the CRM cannot show. Open WhatsApp to see it.]` : (message[media]?.caption ?? '');
};
