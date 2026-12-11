import { createAdapterRegistry, type AdapterRegistry } from './adapter-registry.js';
import { createExotelSmsAdapter } from './exotel-sms/exotel-sms.adapter.js';
import { createImapMailAdapter } from './imap/imap-mail.adapter.js';
import { createMetaWhatsappAdapter } from './meta-whatsapp/meta-whatsapp.adapter.js';
import { createSesEventsAdapter } from './ses-events/ses-events.adapter.js';
import { createTelegramBotAdapter } from './telegram/telegram-bot.adapter.js';
import { createWechatOfficialAccountAdapter } from './wechat/wechat-official-account.adapter.js';
import { createWecomCustomerServiceAdapter } from './wechat/wecom-customer-service.adapter.js';
import { createTestChannelAdapter } from './test-channel/test-channel.adapter.js';
import { createTwilioMessagingAdapter } from './twilio-messaging/twilio-messaging.adapter.js';

// Real provider adapters are registered here as each milestone lands them.
export const createDefaultAdapterRegistry = (): AdapterRegistry =>
  createAdapterRegistry([
    createTestChannelAdapter(),
    createImapMailAdapter(),
    createMetaWhatsappAdapter(),
    createTwilioMessagingAdapter(),
    createExotelSmsAdapter(),
    createSesEventsAdapter(),
    createTelegramBotAdapter(),
    createWechatOfficialAccountAdapter(),
    createWecomCustomerServiceAdapter(),
  ]);
