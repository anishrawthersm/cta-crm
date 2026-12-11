# ADR 0006: Outbound email, suppression and encrypted receipts

Status: accepted (B2, 7 December 2026)

## Context

INSTRUCTIONS §5 needs outbound send from info@ and sales@ (Zoho SMTP), an `EmailProvider` interface with ESP adapters (ZeptoMail first, SES as the spec's reference), suppression and a preference centre, all disabled by default. Spec §5.2 sets the delivery state machine and pre-dispatch checks; §6.3 sets RFC 8058 one-click unsubscribe. B0 noted that receipt payloads must be encrypted before real mail is stored.

## Decision

- **Delivery attempts** live in `cta.delivery_attempt` (forced RLS), unique per workspace + `logicalSendId`. States follow spec §5.2. The worker claims one attempt, evaluates every gate in the same transaction, moves it to `dispatching`, commits, then calls the provider. A crash in between leaves `dispatching`; a sweep moves it to `needs_reconciliation` after 10 minutes. Unknown outcomes are never retried automatically.
- **Gates, in order:** global switch, sender adapter, per-sender `live_send_enabled`, sender state `connected`, test-recipient allowlist, marketing only through an ESP, unsubscribe configured for marketing, suppression, consent ledger, daily cap per sender (IST day, default 20). Each decision is stored with `send-2026-12-07`.
- **EmailProvider** (`src/outbound/email/email-provider.type.ts`) has `send` only. Feedback is a normal `ChannelAdapter` (`ses-events`) so it reuses webhook verification, dedupe, receipts and the outbox. A `retryable` submission outcome was added to the contract for refusals before acceptance (429, SMTP 4xx, connect failures).
- **SES** is called with a small SigV4 signer verified against the AWS test vector, not the AWS SDK. SNS messages are verified with the certificate from an `sns.<region>.amazonaws.com` HTTPS URL and bound to the connection's topic ARN.
- **Suppression** (`cta.suppression`) is separate from consent: hard bounces and complaints block every purpose; unsubscribes block marketing. All-marketing opt-out also writes a consent event. Entries are append-only.
- **Unsubscribe tokens** are AES-256-GCM encrypted (workspace, address, list, issue time), so no address appears in a URL; they expire after 400 days.
- **Receipt encryption:** AES-256-GCM with a keyring (`CTA_PAYLOAD_ENCRYPTION_KEYS`), associated data bound to workspace + connection + dedupe key, key ID stored per row; NULL key ID means plaintext (local stacks, older rows). Production refuses to start without a key.

## Not done

ZeptoMail feedback webhook (its signing scheme must be read in a real account), templates and rendering checks, brand and topic preferences, an admin screen for senders (SQL for now), DKIM/SPF/DMARC (DNS, Anish).
