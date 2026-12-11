# ADR 0002 — CTA package, ingress process and tenant-scoped CTA tables

Status: proposed with B0 · 6 December 2026

## Context

ADR 0001 maps the spec onto the Twenty fork and puts CTA code in `packages/twenty-cta/src/{domain,contracts,connectors,ai,platform}`. B0 needs an outbox, inbound receipts, an event envelope, a test channel adapter and a provider ingress (spec §4, §5.1, §12 milestone 0), without editing Twenty core and while keeping upstream merges painless.

## Decisions

1. **Standalone Yarn project.** `packages/twenty-cta` has its own `package.json`, `yarn.lock` and `nodeLinker: node-modules`, like the apps under `packages/twenty-apps/`. It is not added to the root workspaces, so root `package.json` and `yarn.lock` stay identical to upstream. Dependencies are kept small: `pg`, `zod`, `uuid`; tests use Vitest; lint uses oxlint with the repo's house rules (types over interfaces, no default exports, no `any`).
2. **Own Postgres schema `cta`.** CTA tables live in schema `cta` of the same database as Twenty and are created by numbered SQL migrations under `src/platform/database/migrations/`, applied by `yarn db:migrate` with an advisory lock and checksum check (an edited applied migration stops the run). Changes follow expand-and-contract; a committed migration is never edited.
3. **Tenant = Twenty workspace, enforced with forced RLS.** Every CTA tenant table carries `workspace_id`, has `ENABLE` and `FORCE ROW LEVEL SECURITY`, and a policy bound to `cta.current_workspace_id()`, which reads a transaction-local setting. Runtime code always runs as the `cta_app` role (`SET LOCAL ROLE cta_app` in every transaction), which is `NOLOGIN`, `NOBYPASSRLS` and owns nothing. Foreign keys are tenant-aware (`(workspace_id, id)`). Production logs in as a dedicated `cta_service` role that is only a member of `cta_app`.
4. **Cross-tenant routing through two narrow functions.** Webhook routing must find the tenant from the connection ID alone, and the worker must find tenants with pending work. Both go through `SECURITY DEFINER` functions owned by `cta_router`, which has column-level `SELECT` on routing columns only (never payloads) and cannot be assumed by `cta_service`.
5. **Ingress is a separate small Node HTTP process** (`src/ingress/`), not a NestJS module inside `twenty-server`. Webhook intake needs raw bytes, a size limit, signature checks, a receipt insert and a fast ack, none of which need Twenty's auth or DI. Keeping it out of `twenty-server` avoids core edits and lets it deploy and scale on its own (spec §4 `apps/ingress`). CTA endpoints that need Twenty auth (`/api/v1/...` commands from B1) will be Twenty app logic functions or a CTA NestJS module; that choice is recorded per endpoint when it lands.
6. **Worker loop with an outbox relay instead of Temporal or BullMQ for B0.** `src/worker/` claims pending receipts and outbox rows per tenant with `FOR UPDATE SKIP LOCKED`, one bounded batch per tenant per cycle. Normalization writes outbox events and moves the receipt checkpoint in the same transaction; event IDs are UUIDv5 of the receipt, so a retry after a crash cannot duplicate events. Publishing is at least once behind an `EventPublisher` interface; B2 adds a publisher into Twenty's BullMQ queues. Temporal stays deferred per ADR 0001.
7. **Credentials by reference.** Tables store references such as `env:CTA_ZOHO_MAIL_SECRET` (a check constraint rejects anything else); values live in the host's environment or secret manager. A `vault:` scheme is added when a secret manager exists (B7).

## Consequences

- No Twenty core file is edited for B0 apart from `.gitignore` and a new CI workflow, both logged in `docs/cta/core-changes.md`.
- AC-01 isolation for CTA tables is proven by tests that use two synthetic workspaces with colliding provider IDs. Isolation of Twenty's own objects relies on Twenty's schema-per-workspace design and upstream tests.
- Receipt payloads are stored unencrypted in B0 because only synthetic data flows. Envelope encryption of payloads is required before real mail is stored (B2, spec §5.1, §9).
- The CTA CI job installs only this package, so it is fast and independent of the monorepo build. The fork's Docker image is built in a separate CI job that runs when the stack or migrations change.
