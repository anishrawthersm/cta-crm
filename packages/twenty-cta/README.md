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
| `src/connectors/` | Adapter registry and the synthetic `test-channel` adapter |
| `src/ingress/` | Provider webhook HTTP process: `POST /ingress/v1/connections/{connectionId}/webhook`, `/healthz`, `/readyz` |
| `src/worker/` | Worker loop: normalize pending receipts, relay outbox, per-tenant fairness |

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
| `CTA_TEST_DATABASE_URL` | tests | Throwaway test database |
| any `env:NAME` reference | ingress | Webhook secrets named by `cta.channel_connection.webhook_secret_ref` |

## Webhook flow

1. Provider posts to `/ingress/v1/connections/{connectionId}/webhook`. The tenant comes from the connection record, never from the request.
2. The adapter verifies the signature over the raw bytes and returns a dedupe key (provider event ID, or a deterministic semantic key).
3. The receipt is stored once per tenant + connection + dedupe key; a repeat returns `200 duplicate` and increments `duplicate_count`. First delivery returns `202 accepted`.
4. The worker normalizes the receipt into CloudEvents envelopes and writes them to `cta.outbox_event` in the same transaction that marks the receipt `normalized`. Failures back off and quarantine after 5 attempts; `replayQuarantinedReceipt` re-runs processing only.
5. The relay publishes outbox events at least once; consumers dedupe by event ID.

Live sends are not implemented in B0. Every connection starts with `live_send_enabled = false`.
