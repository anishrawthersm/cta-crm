# twenty-cta

Central Trade Agency extensions for the Twenty fork: provider ingress, inbound receipts, transactional outbox, event envelope, connector contract and (from later milestones) CTA domain logic, connectors and the AI gateway. Design: `docs/cta/adr/0001-stack-on-twenty-fork.md` and `docs/cta/adr/0002-cta-package-ingress-and-tenant-tables.md`. Requirements and test coverage: `docs/cta/requirements-to-tests.md`.

This is a standalone Yarn project (own `yarn.lock`), not a root workspace.

## Layout

| Path | Contents |
|---|---|
| `src/contracts/` | CloudEvents envelope, event types, `ChannelAdapter` contract (spec §5.1), connection states, `unsupported_capability` |
| `src/platform/database/` | `cta` schema migrations (forced RLS), migrator, tenant transactions |
| `src/platform/inbound/` | Receipt persistence with dedupe, receipt processor (receipt → outbox in one transaction), quarantine and replay |
| `src/platform/outbox/` | Outbox insert and relay with backoff |
| `src/platform/idempotency/` | `Idempotency-Key` handling bound to tenant, principal, operation and request hash |
| `src/platform/{logging,credentials,http}/` | Redacting JSON logger, credential references, RFC 9457 problem details |
| `src/connectors/` | Adapter registry, the synthetic `test-channel` adapter and the read-only `imap-mail` (Zoho Mail) connector |
| `src/ingress/` | Provider webhook HTTP process: `POST /ingress/v1/connections/{connectionId}/webhook`, `/healthz`, `/readyz` |
| `src/ai/` | AI gateway (ADR 0005): Anthropic Messages adapter, model roles, operator prices, budget reservation, usage ledger, `enquiry-parse` task, enriching publisher |
| `src/worker/` | Worker loop: IMAP sync, normalize pending receipts, relay outbox, per-tenant fairness |

## Setup

Requires Node 26 (`.nvmrc`), Corepack and PostgreSQL 16.

```bash
cd packages/twenty-cta
corepack enable
yarn install
cp .env.example .env   # local values only; .env is git-ignored
```

## Run

```bash
export CTA_DATABASE_URL=postgres://postgres:postgres@localhost:5432/cta_dev
yarn db:migrate        # applies src/platform/database/migrations/*.sql to schema cta
yarn ingress:start     # port CTA_INGRESS_PORT (default 3010)
yarn worker:start
```

Runtime queries run as role `cta_app`. In production create a login role that is only a member of `cta_app` (for example `CREATE ROLE cta_service LOGIN PASSWORD '...' IN ROLE cta_app`) and use it in `CTA_DATABASE_URL` for ingress and worker; run migrations with the database owner.

## Test

```bash
yarn lint
yarn typecheck
yarn test:unit
CTA_TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5432/cta_test yarn test:integration
```

Integration tests drop and recreate schema `cta` in the test database; point them at a throwaway database.

Full local stack (Twenty server, worker, Postgres, Redis via Docker, plus CTA migrations and ingress readiness):

```bash
scripts/check-local-stack.sh            # published twentycrm/twenty image
scripts/check-local-stack.sh --build    # build the fork image first
```

## Configuration

| Variable | Used by | Purpose |
|---|---|---|
| `CTA_DATABASE_URL` | migrator, ingress, worker | Postgres connection |
| `CTA_DATABASE_POOL_SIZE` | ingress, worker | Pool size (default 10) |
| `CTA_INGRESS_PORT` | ingress | Listen port (default 3010) |
| `CTA_INGRESS_MAX_BODY_BYTES` | ingress | Webhook size limit (default 1 MiB) |
| `CTA_WORKER_IDLE_DELAY_MS` | worker | Sleep when idle (default 1000) |
| `CTA_MAIL_SYNC_INTERVAL_MS` | worker | IMAP sync interval (default 120000) |
| `CTA_TWENTY_API_URL`, `CTA_TWENTY_API_KEY` | worker | When set, email events are delivered to the CTA app route `/s/enquiries/ingest` |
| `CTA_AI_ENABLED` | worker | `true` turns the AI gateway on (default off) |
| `CTA_AI_DISABLED_TASKS` | worker | Comma-separated task keys to switch off, e.g. `enquiry-parse` |
| `CTA_AI_MODEL_PRICES` | worker | JSON: `{"claude-sonnet-5-5": {"inputUsdPerMillionTokens": …, "outputUsdPerMillionTokens": …, "effectiveFrom": "YYYY-MM-DD", "source": "<pricing page URL>"}}`; a model without a price never runs |
| `CTA_AI_DEFAULT_MONTHLY_BUDGET_USD` | worker | Monthly AI budget per workspace; no budget means every call is denied |
| `CTA_ANTHROPIC_API_KEY` | worker | Anthropic API key (server secret) |
| `CTA_TWENTY_WORKSPACE_ID` | worker | Twenty workspace the API key belongs to; enables daily Company summaries |
| `CTA_SUMMARY_INTERVAL_MS` | worker | Company summary interval (default 86400000) |
| `CTA_TEST_TWENTY_API_URL`, `CTA_TEST_TWENTY_API_KEY` | tests | Opt-in live check of the summary job against a Twenty server with the CTA app |
| `CTA_TEST_DATABASE_URL` | tests | Throwaway test database |
| `CTA_TEST_IMAP_HOST`, `CTA_TEST_IMAP_PORT` | tests | GreenMail test server (default 127.0.0.1:3143) |
| any `env:NAME` reference | ingress, worker | Webhook secrets (`webhook_secret_ref`) and sender credentials (`credential_ref`) |
| `CTA_PAYLOAD_ENCRYPTION_KEYS` | ingress, worker | `keyId:base64-32-bytes[,olderId:key]`; first key encrypts receipts and unsubscribe tokens, older keys still decrypt. Required when `NODE_ENV=production` or `CTA_REQUIRE_PAYLOAD_ENCRYPTION=true` |
| `CTA_OUTBOUND_EMAIL_ENABLED` | worker | `true` allows email dispatch at all (default off: every queued send is cancelled with `outbound_disabled`) |
| `CTA_OUTBOUND_TEST_RECIPIENT_DOMAINS` | worker | Comma-separated domains; when set, only these recipients can be sent to |
| `CTA_EMAIL_DAILY_EXTERNAL_CAP`, `CTA_EMAIL_CAPPED_SENDERS`, `CTA_EMAIL_BLOCKED_SENDERS`, `CTA_EMAIL_INTERNAL_DOMAINS` | worker | INSTRUCTIONS §5 rules for every external email: defaults 20 a day counted together from `info@centraltradeagency.co.in` and `info@centraltradeagency.com` (India day), never from `mail@`, CTA domains internal. External recipients also need ListClean evidence (`POST /internal/v1/email-verifications`); see `docs/cta/guides/email-campaigns.md` |
| `CTA_PUBLIC_BASE_URL` | worker | Public HTTPS origin of the ingress, used in List-Unsubscribe links; marketing mail is refused without it |
| `CTA_INTERNAL_API_TOKEN` | ingress | Shared admin bearer token (32+ chars) for every `/internal/v1/*` route. Agents should get scoped keys instead (`yarn agent-keys`, see `docs/cta/guides/agent-keys.md`); retire this token once the CRM app runs on a scoped key |
| `CTA_WEB_ENQUIRY_ENABLED`, `CTA_API_ENQUIRY_ENABLED` | ingress | `true` opens `POST /public/enquiries` (website form) and `POST /internal/v1/enquiries` (partners, internal token); both default off. Other `CTA_WEB_ENQUIRY_*` settings: `docs/cta/guides/website-enquiries.md` |

Set or check a workspace's monthly AI budget: `yarn ai:budget set --workspace <id> --period 2026-12 --limit 20`, then `yarn ai:budget report --workspace <id>`.

## Connecting a Zoho mailbox (read-only)

Design: `docs/cta/adr/0004-read-only-zoho-imap-connector.md`. Folders are opened with `EXAMINE`, so the server refuses any flag, move or delete; mail is never marked read.

1. In Zoho Mail for the mailbox, enable IMAP access and create an app-specific password (Anish).
2. Put the password in the worker's environment, e.g. `CTA_ZOHO_MAIL_COM_MAIN=...` (never in git or the database).
3. Create the connection (SQL as the database owner, or the admin API when it lands):

```sql
SET ROLE cta_app; SELECT set_config('cta.workspace_id', '<twenty workspace id>', true);
INSERT INTO cta.channel_connection (workspace_id, adapter_key, display_name, state, credential_ref, settings)
VALUES ('<twenty workspace id>', 'imap-mail', 'mail@centraltradeagency.com (read-only)', 'connected',
        'env:CTA_ZOHO_MAIL_COM_MAIN',
        '{"host": "imap.zoho.com", "username": "mail@centraltradeagency.com", "folders": ["INBOX"]}');
```

Use `imap.zoho.in` for .co.in mailboxes. GreenMail for local tests: `docker run -d -p 3143:3143 -e GREENMAIL_OPTS='-Dgreenmail.setup.test.all -Dgreenmail.hostname=0.0.0.0 -Dgreenmail.auth.disabled' greenmail/standalone:2.1.3`.

## Outbound email

Design: `docs/cta/adr/0006-outbound-email-and-suppression.md`. Nothing is sent unless `CTA_OUTBOUND_EMAIL_ENABLED=true` **and** the sender connection has `live_send_enabled = true` and state `connected`.

1. A sender is a `cta.channel_connection` with adapter key `email-smtp` (Zoho mailbox), `email-zeptomail` or `email-ses` (ESPs). Non-secret settings: `fromAddress`, `fromName`, `replyTo`, `dailyCap` (default 20) and the provider's host/region fields; the secret is the `credential_ref`.
2. Queue with `POST /internal/v1/messages` (`logicalSendId`, `connectionId`, `purpose`, optional `listId`, `to`, `subject`, `text`). The same `logicalSendId` never sends twice.
3. The worker checks, right before sending: switches, sender health, test-recipient allowlist, marketing only through an ESP with unsubscribe configured, suppression list, consent ledger, daily cap (IST day). The decision and policy version are stored on the attempt.
4. Outcomes: `provider_accepted`, `definitively_rejected`, `queued` again for a refusal before acceptance (backoff with jitter, honours Retry-After, 5 attempts), `needs_reconciliation` when the provider may have sent it. Nothing is retried automatically after an unknown outcome.
5. Marketing mail carries `List-Unsubscribe` and `List-Unsubscribe-Post` (RFC 8058) with an encrypted token. `POST /u/v1/unsubscribe` suppresses at once; `/u/v1/preferences` shows the state and offers list or all-marketing opt-out. GET never changes anything.
6. SES feedback: point the configuration set's SNS topic at `/ingress/v1/connections/{ses-events connection id}/webhook` with `settings.topicArn` set. Permanent bounces and complaints suppress the address for every purpose.

## Webhook flow

1. Provider posts to `/ingress/v1/connections/{connectionId}/webhook`. The tenant comes from the connection record, never from the request.
2. The adapter verifies the signature over the raw bytes and returns a dedupe key (provider event ID, or a deterministic semantic key).
3. The receipt is stored once per tenant + connection + dedupe key; a repeat returns `200 duplicate` and increments `duplicate_count`. First delivery returns `202 accepted`.
4. The worker normalizes the receipt into CloudEvents envelopes and writes them to `cta.outbox_event` in the same transaction that marks the receipt `normalized`. Failures back off and quarantine after 5 attempts; `replayQuarantinedReceipt` re-runs processing only.
5. The relay publishes outbox events at least once; consumers dedupe by event ID.

Live sends are not implemented in B0. Every connection starts with `live_send_enabled = false`.
