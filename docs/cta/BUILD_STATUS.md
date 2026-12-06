# CTA CRM build status

Updated after every milestone of a continuous build (`docs/cta/BUILD_PLAN.md` step 4).

## Current run

Continuous build approved by Anish on 6 December 2026, spend limit $50 (INSTRUCTIONS.md §8).

| Build # | Milestone | Branch | PR | Status | Spend so far (run total, estimate) |
|---|---|---|---|---|---|
| B0 | Foundation | `cta/b0-foundation` | not opened: GitHub write access missing (see blocker 1) | done locally, push blocked on Anish | ~$6 |
| B1 | Core CRM | `cta/b1-core-crm` | — | next | — |
| B2 | Email and service | — | — | not started | — |
| B3 | Managed AI (CTA scope) | — | — | not started | — |
| B4 | Messaging and calls | — | — | not started | — |
| B5 | Telegram and WeChat | — | — | not started | — |
| B6 | Sales and service depth | — | — | not started | — |
| B7 | Production rollout | — | — | not started | — |

Spend figures are estimates from token usage; the agent cannot read the billing meter.

## B0 Foundation

### What landed

- `docs/cta/requirements-to-tests.md`: every spec requirement (§1–§14) and AC-01..AC-17 mapped to a build milestone and a test file or `planned`.
- `docs/cta/adr/0002-cta-package-ingress-and-tenant-tables.md`: standalone CTA package, `cta` schema with forced RLS, ingress process, worker/outbox design, credential references.
- `packages/twenty-cta` skeleton (standalone Yarn project, Vitest, oxlint, strict TypeScript).
- Contracts: CloudEvents 1.0 envelope with schema version, tenant, correlation, causation, provider and ingestion time (spec §12.2); `ChannelAdapter` contract and capability manifest (spec §5.1); connection progress states; `unsupported_capability` for missing optional operations.
- Platform: `cta` schema migration with `channel_connection`, `inbound_receipt`, `outbox_event`, `idempotency_record`; forced RLS; `cta_app` runtime role (no BYPASSRLS, owns nothing); `cta_router` routing functions that never return payloads; tenant-aware foreign keys; checksummed migrator with advisory lock.
- Inbound receipts with per-tenant/per-connection dedupe and duplicate counting; receipt processor that writes outbox events and advances the checkpoint in one transaction, with deterministic event IDs, backoff, quarantine and processing-only replay.
- Outbox relay (at least once, backoff, per-tenant fairness); idempotency keys bound to tenant, principal, operation and request hash (replay returns stored result, different payload is a conflict).
- Synthetic `test-channel` adapter (HMAC over raw bytes + timestamp, semantic dedupe fallback); ingress HTTP process with size limit, connection-based tenant routing, paused-intake 503, RFC 9457 problem responses, correlation IDs, `/healthz` and `/readyz`; worker loop.
- Redacting JSON operator logger; `env:` credential references.
- `scripts/check-local-stack.sh`: fresh install of Twenty (server, worker, Postgres 16, Redis) with Docker Compose, CTA migrations into the same database, CTA ingress readiness. `--build` builds the fork image.
- `.github/workflows/ci-cta.yaml`: lint, typecheck, unit + integration tests on Postgres 16, TruffleHog secret scan, fork-image fresh-install job.
- `docs/cta/release-registry.md` (spec §12.1), `.gitignore` `.env*` rule, `docs/cta/core-changes.md` entries.

### Tests run (local sandbox, Node 22.23, PostgreSQL 16)

| Check | Result |
|---|---|
| `yarn lint` (oxlint) | 0 warnings, 0 errors |
| `yarn typecheck` (tsc strict) | pass |
| `yarn test:unit` | 7 files, 22 tests pass |
| `yarn test:integration` | 7 files, 37 tests pass (tenant isolation 9, duplicate webhook 8, idempotency 6, receipt processor 4, outbox 3, migrations 4, readiness 3) |
| `scripts/check-local-stack.sh` (published `twentycrm/twenty:latest`) | pass twice from empty volumes: Twenty `/healthz` ok, CTA migrations applied, CTA `/readyz` ok |
| `scripts/check-local-stack.sh --build` (fork image) | not run locally: blocked by sandbox network (blocker 2); runs in CI job `local-stack` |

### Milestone 0 exit evidence (spec §12)

- Fresh install and readiness checks pass: yes (published image locally; fork image in CI once a PR exists).
- Two tenants isolated: yes for CTA tables, jobs and the ingress API (`tenant-isolation`, `duplicate-webhook`, `outbox-relay` tests). Twenty's own UI, media and search isolation is upstream (schema per workspace) and is not re-tested here.
- Synthetic webhook produces one event after duplicate delivery: yes (`duplicate-webhook` test, by provider event ID and by semantic key).
- OIDC: Twenty's built-in auth is used (ADR 0001); no enterprise SSO files copied.

### Assumptions

- The CTA milestone in `CLAUDE.md` says branches `cta/m<n>-<slug>`; BUILD_PLAN.md and the kickoff message say `cta/b<n>-<slug>`. The newer `b` naming is used.
- Receipt payloads are stored unencrypted while only synthetic data flows; encryption is required before B2 stores real mail.

## Blockers

| # | Blocker | Needs | Impact |
|---|---|---|---|
| 1 | The GitHub integration used by the agent gets `403 Resource not accessible by integration` when creating a branch in `anishrawthersm/cta-crm`, and the sandbox has no git credentials. Branches cannot be pushed and PRs cannot be opened. | Anish: give the agent's GitHub app `Contents: write` and `Pull requests: write` on the repo, or provide an authorization token for this repository in the session. | Work is committed locally on `cta/b0-foundation`. A git bundle and patch series are attached to the session outputs so nothing is lost. |
| 2 | Building the fork's Docker image needs `dl-cdn.alpinelinux.org`, which the sandbox network blocks. | Nothing from Anish for now: the CI job `local-stack` builds it on GitHub runners once a PR exists. | Local fresh-install check used the published `twentycrm/twenty:latest` image. |
| 3 | Node 26 (repo `.nvmrc`) is not installed in the sandbox; tests ran on Node 22. | Nothing: CI uses `.nvmrc`. | None expected; code uses no Node 26-only APIs. |
