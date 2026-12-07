import type { ConnectionState } from './connection-state.js';
import type { EventType } from './event-types.js';

export const CHANNEL_CAPABILITIES = [
  'receive',
  'send',
  'reply',
  'sync_history',
  'import_contacts',
  'send_templates',
  'send_media',
  'join_group_flows',
  'show_receipts',
  'initiate_call',
  'record',
  'transcribe',
  'unsubscribe',
] as const;

export type ChannelCapability = (typeof CHANNEL_CAPABILITIES)[number];

export type CapabilityDeclaration = {
  capability: ChannelCapability;
  supported: boolean;
  regions: string[];
  accountTypes: string[];
  providerPermissions: string[];
  scopes: string[];
  entitlements: string[];
  approvalRequired?: string;
  setupGuidance?: string;
};

export type CapabilityManifest = {
  adapterKey: string;
  manifestVersion: string;
  displayName: string;
  documentationUrls: string[];
  capabilities: CapabilityDeclaration[];
};

export type ConnectionRef = {
  connectionId: string;
  workspaceId: string;
  adapterKey: string;
};

export type ConnectionProbe = {
  state: ConnectionState;
  checkedAt: string;
  details: Record<string, string | number | boolean>;
};

export type RawWebhookRequest = {
  connection: ConnectionRef;
  // Resolved from the connection's credential reference by the ingress; never logged.
  webhookSecret: string | undefined;
  headers: Record<string, string | undefined>;
  query: Record<string, string>;
  // Non-secret connection settings, e.g. the public webhook URL a provider signs.
  settings: Record<string, unknown>;
  rawBody: Buffer;
  receivedAt: Date;
};

export type SubscriptionChallenge = {
  connection: ConnectionRef;
  query: Record<string, string>;
  // Resolved from the connection's settings.verifyTokenRef by the ingress; never logged.
  verifyToken: string | undefined;
  settings?: Record<string, unknown>;
};

export type SubscriptionChallengeResult = { status: number; body: string };

export type WebhookRejectionReason =
  | 'invalid_signature'
  | 'stale_timestamp'
  | 'malformed_payload'
  | 'missing_credentials';

export type WebhookAcceptance =
  | {
      outcome: 'accepted';
      dedupeKey: string;
      dedupeBasis: 'provider_event_id' | 'semantic';
      providerEventType: string;
      providerTime: Date | undefined;
    }
  | { outcome: 'rejected'; reason: WebhookRejectionReason };

export type AuthorizedReceipt = {
  receiptId: string;
  connection: ConnectionRef;
  rawBody: Buffer;
  receivedAt: Date;
  providerTime: Date | undefined;
  // Non-secret connection settings at processing time, e.g. authorized group IDs.
  settings?: Record<string, unknown>;
};

export type CanonicalEvent = {
  type: EventType;
  occurredAt: Date;
  providerTime: Date | undefined;
  // Opaque: never an email address, phone number or messenger ID.
  subject: string;
  data: Record<string, unknown>;
};

export type SyncRequest = { connection: ConnectionRef; cursor: string | undefined };
export type SyncPage = { nextCursor: string | undefined; receipts: Buffer[] };

export type AuthorizedSendCommand = {
  connection: ConnectionRef;
  logicalSendId: string;
  recipient: string;
  body: string;
};

export type ProviderSubmission =
  | { outcome: 'provider_accepted'; providerMessageId: string }
  | { outcome: 'definitively_rejected'; providerCode: string }
  | { outcome: 'acceptance_unknown'; providerCode: string | undefined }
  // The provider refused before accepting (rate limit, temporary unavailability), so a retry cannot duplicate.
  | { outcome: 'retryable'; providerCode: string; retryAfterSeconds?: number };

export type DeliveryAttemptRef = { attemptId: string; connection: ConnectionRef };
export type ProviderResolution = {
  status: 'provider_accepted' | 'definitively_rejected' | 'still_unknown';
  providerMessageId: string | undefined;
};

export type SubscriptionRef = { subscriptionId: string; connection: ConnectionRef };
export type SubscriptionRenewal = { expiresAt: string };
export type DisconnectResult = { state: 'disconnected'; revokedAt: string };

// Spec §5.1 ChannelAdapter, written as a type per repo conventions.
export type ChannelAdapter = {
  manifest: CapabilityManifest;
  // Fixed body some providers require on success (WeChat treats anything but "success" as a failure).
  acknowledgement?: { contentType: string; body: string };
  probe(connection: ConnectionRef): Promise<ConnectionProbe>;
  acceptWebhook(request: RawWebhookRequest): Promise<WebhookAcceptance>;
  // Provider subscription handshake on GET (e.g. Meta hub.challenge).
  verifySubscription?(challenge: SubscriptionChallenge): Promise<SubscriptionChallengeResult>;
  normalize(receipt: AuthorizedReceipt): AsyncIterable<CanonicalEvent>;
  sync?(input: SyncRequest): Promise<SyncPage>;
  send?(input: AuthorizedSendCommand): Promise<ProviderSubmission>;
  reconcile?(attempt: DeliveryAttemptRef): Promise<ProviderResolution>;
  renew?(subscription: SubscriptionRef): Promise<SubscriptionRenewal>;
  disconnect(connection: ConnectionRef): Promise<DisconnectResult>;
};

export type OptionalAdapterOperation = 'sync' | 'send' | 'reconcile' | 'renew';
