import { toDigits } from './whatsapp-settings';

export type KeyValueStore = {
  get<TValue>(key: string): Promise<TValue | null>;
  set(key: string, value: unknown): Promise<unknown>;
};

export type ConversationState = { lastInboundAt?: string; lastInboundMessageId?: string; hasOptedOut?: boolean };

// One minute short of Meta's 24 hours, so a reply cannot expire on its way.
const SERVICE_WINDOW_MILLISECONDS = 24 * 60 * 60 * 1000 - 60_000;
const OPT_OUT_KEYWORDS = new Set(['stop', 'unsubscribe', 'optout', 'opt out']);
const OPT_IN_KEYWORDS = new Set(['start', 'subscribe', 'optin', 'opt in']);

const conversationKey = (threadExternalId: string) => `whatsapp:conversation:${threadExternalId}`;
const userPhoneKey = (userId: string) => `whatsapp:user-phone:${userId}`;

export const readConversationState = async (store: KeyValueStore, threadExternalId: string): Promise<ConversationState> =>
  (await store.get<ConversationState>(conversationKey(threadExternalId))) ?? {};

export const isServiceWindowOpen = ({ lastInboundAt }: ConversationState, now: Date): boolean =>
  lastInboundAt !== undefined && now.getTime() - new Date(lastInboundAt).getTime() < SERVICE_WINDOW_MILLISECONDS;

export const recordInboundMessage = async (
  store: KeyValueStore,
  threadExternalId: string,
  message: { id: string; receivedAt: Date; text: string },
): Promise<void> => {
  const state = await readConversationState(store, threadExternalId);
  // Meta can redeliver days later and out of order; an older message must not undo a newer one.
  if (state.lastInboundAt !== undefined && new Date(state.lastInboundAt) >= message.receivedAt) return;

  const keyword = message.text.trim().toLowerCase();
  await store.set(conversationKey(threadExternalId), {
    lastInboundAt: message.receivedAt.toISOString(),
    lastInboundMessageId: message.id,
    hasOptedOut: OPT_OUT_KEYWORDS.has(keyword) || (state.hasOptedOut === true && !OPT_IN_KEYWORDS.has(keyword)),
  } satisfies ConversationState);
};

export type Customer = { threadExternalId: string; handle: string; phoneDigits: string | undefined };

export const customerFromPhone = (phone: string): Customer => {
  const phoneDigits = toDigits(phone);
  return { threadExternalId: phoneDigits, handle: `+${phoneDigits}`, phoneDigits };
};

// WhatsApp hides the number of people who use a username. Meta still sends a user ID, which is
// remembered next to the number whenever both are known so the conversation stays in one thread.
export const resolveCustomer = async (
  store: KeyValueStore,
  { phone, userId }: { phone: string | undefined; userId: string | undefined },
): Promise<Customer | undefined> => {
  if (phone) {
    const customer = customerFromPhone(phone);
    if (userId && (await store.get<string>(userPhoneKey(userId))) !== customer.phoneDigits) {
      await store.set(userPhoneKey(userId), customer.phoneDigits);
    }
    return customer;
  }
  if (!userId) return undefined;

  const knownPhone = await store.get<string>(userPhoneKey(userId));
  // The channel needs a phone-shaped handle; no real number starts with zeros, so this cannot match a person.
  return knownPhone ? customerFromPhone(knownPhone) : { threadExternalId: userId, handle: `+000${toDigits(userId)}`, phoneDigits: undefined };
};
