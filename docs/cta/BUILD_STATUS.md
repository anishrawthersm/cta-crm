# CTA CRM build status

Updated after every milestone of a continuous build (`docs/cta/BUILD_PLAN.md` step 4).

## Current run

Continuous build approved by Anish on 6 December 2026, spend limit $50 (INSTRUCTIONS.md §8). From 7 December 2026 the run continues on Anish's laptop with Claude Code, at his request; the Console session is paused and laptop spend is not on the Console meter.

| Build # | Milestone | Branch | PR | Status | Spend so far (run total, estimate) |
|---|---|---|---|---|---|
| B0 | Foundation | `cta/b0-foundation` | [#2](https://github.com/anishrawthersm/cta-crm/pull/2) (draft) | done locally, push blocked on Anish | ~$6 |
| B1 | Core CRM | `cta/b1-core-crm` (from `claude/project-thread-4mwbe2`) | [#3](https://github.com/anishrawthersm/cta-crm/pull/3) (draft) | done locally; real-sheet import waits on blocker 4 | ~$19 |
| B2 | Email and service | `cta/b2-zoho-imap` (stacked on B0); `cta/b2-enquiry-ingest` (stacked on B1); `cta/b2-email-send` (stacked on B4) | [#4](https://github.com/anishrawthersm/cta-crm/pull/4), [#5](https://github.com/anishrawthersm/cta-crm/pull/5), send-path PR (drafts) | done locally (connector + ingest + end-to-end demo); live mailbox waits on blocker 5 | actual Console spend at end of B2: $18.06 |
| B3 | Managed AI (CTA scope) | `cta/b3-ai-gateway` (stacked on `cta/b2-zoho-imap`); `cta/b3-ai-enquiry-parse` (stacked on `cta/b2-enquiry-ingest`) | [#6](https://github.com/anishrawthersm/cta-crm/pull/6), [#7](https://github.com/anishrawthersm/cta-crm/pull/7) (drafts) | gateway, ledger, budgets, budget admin, LLM enquiry parser, follow-up ranking and quote drafting done locally; company summaries, daily digest and evaluation suite done; approvals deferred until AI proposes external actions; live AI waits on blocker 6 | Console $31.86 at start of large run 2 |
| B4 | Messaging and calls | `cta/b4-messaging` (stacked on `cta/b3-ai-gateway`) | [#8](https://github.com/anishrawthersm/cta-crm/pull/8) (draft) | WhatsApp, Twilio and Exotel inbound, consent ledger and eligibility done against fixtures; sending and voice wait on a sandbox account (blocker 7) | Console $46.40 at start of large run 4 |
| B5 | Telegram and WeChat | `cta/b5-telegram-wechat` (stacked on `cta/b2-email-send`) | PR pending (draft) | Telegram, WeChat Official Account and WeCom Customer Service adapters done against fixtures; live use waits on bots/accounts and a PIPL review | laptop run |
| B6 | Sales and service depth | `cta/b6-sales-depth` (stacked on `cta/b3-ai-enquiry-parse`); `cta/b6-workflows-erp` (stacked on `cta/b2-cases-sla`) | [#9](https://github.com/anishrawthersm/cta-crm/pull/9), part 2 PR pending (drafts) | supplier-quote writes, approval with frozen terms, threshold, read-only MCP access, order handoff; part 2: versioned sequences with stop rules, ERP CSV export and decisions, renewals; real ERP adapter waits on Anish's choice | Console $62.01 at start of large run 6 |
| B9 | Open and verify locally | `cta/b9-local-dashboard` (stacked on B8) | PR pending (draft) | one-command local start (PowerShell and sh), demo compose, synthetic demo data, "CRM health and demo" dashboard with 12 self-tests, engine health endpoint, guide; running it waits on Docker Desktop | laptop run |
| B8 | Command layer for owners | `cta/b8-command-layer` (on `cta/b7-production`, with `cta/b6-workflows-erp` merged in) | PR pending (draft) | review, design (ADR 0009, owner guide), command registry with 23 commands, AI and rule planners, preview / confirm / undo, command log, photo/PDF/CSV input, chat panel, agent and MCP tool done; live AI and the panel in a running Twenty need Docker and a key | laptop run |
| B7 | Production rollout | `cta/b7-production` (stacked on `cta/b5-telegram-wechat`) | PR pending (draft) | deployment plan, production Compose, Caddy HTTPS, encrypted backups, restore drill, smoke check and CI config validation written; running them waits on Anish's host, DNS and approval | laptop run |

| V4 | Vendor desk and CRM integration | `cta/v4-vendor-desk` (stacked on V3) | PR open (#42) | done: Vendor desk page (to do, start something, who can supply, overview), Next step panel on every vendor record and a Vendor tab on companies, ten lists and a menu folder, three questions in the command panel, vendor work in the daily digest, a 07:45 IST check that finishes steps cut short and reports edited history, a health check, vendor import with a trial run, demo data for a local server; a lookup of a missing record now answers "not found" instead of failing; guide in `docs/cta/guides/vendor-management.md`, all 144 backlog requirements answered in `docs/cta/vendors/coverage.md` | Duet session |
| V3 | Vendor bills, bank details, agreements and scorecards | `cta/v3-vendor-money` (stacked on V2) | PR open (#41) | done: bills matched to the order and the goods released, the rest held with a reason; duplicate bills caught; credit notes and disputes; bank detail changes with a payment stop, an outside check and two finance approvals; agreements with a ceiling and notice dates; scorecards that show no total when too little is known; nothing is paid from the CRM | Duet session |
| V2 | Vendor buying and quality | `cta/v2-vendor-buying` (stacked on V1) | PR open (#40) | done: price requests, landed cost in rupees at a dated rate, weighted comparison, awards, orders, receipts, specifications, lots with quarantine and release, issues with a check of the fix, trace from lot to customer; nothing is sent to a vendor | Duet session |
| V1 | Vendor files, documents, policy and approvals | `cta/v1-vendor-approvals` (stacked on C21) | PR open (#39) | done: comparison of vendor systems, plan and ADR 0010; 15 vendor record types; approvals for one vendor, product, site, amount and period; versioned policy with a trial; waivers; exit; a history entry for every step | Duet session |
| C21 | Phase 2 close: erasure gap, requirements map, build status, registry | `cta/b30-phase-2-close` (stacked on C20) | PR open (#37) | done: erasure by email now also reaches web-form and API enquiry decisions (hashed email, hashed client address and fingerprint blanked, the decision kept for counts; migration 0013), and erasure by phone finds a phone typed with spaces or a leading 0 in enquiry events; every row of `requirements-to-tests.md` checked: rows built in C14 to C20 confirmed against their test files, 15 rows that were `planned` now `partial` with the tests that prove them, and the 18 still `planned` each say why; release registry brought up to C20; "Where it stands at the end of phase 2" added to `COMPLETION_PLAN.md` | Duet session |
| C20 | Operator controls: pauses, status and versioned settings | `cta/b29-operator-controls` (stacked on C19) | PR open (#36) | done: pause and resume by workspace, channel (email, WhatsApp, SMS, Telegram, WeChat), sender address or connection, and campaign, each with who, when and a reason; the pause is checked first in the same dispatch gate as the send switches and the C17 cap, so held sends wait with `paused_<scope>` and are never dropped, and a resume releases them at once; `yarn controls` CLI and `controls:manage` scope on `/internal/v1/operator/*`; `GET /internal/v1/operator/status` shows every live switch, every pause, today's info@ count against the cap, waiting sends by channel and reason and connection health, never secrets, recipients or bodies; the pause list and a lower-only daily email cap are saved as immutable numbered versions (who, when, note, diff), other changes are previewed as old and new values before they can be published, a stale or expired preview is refused, and any version can be restored as a new one; environment settings stay as they are and are listed in `docs/cta/guides/operator-controls.md` | Duet session |
| C19 | Agent API hardening: scoped keys, versions, audit, bound approvals | `cta/b28-agent-api-hardening` (stacked on C18) | PR open (#35) | done: engine service keys stored as SHA-256 hashes, one workspace each, with scopes (read-only, enquiries:write, messages:write, suppressions:write, verifications:write, webhooks:manage, ai:use, audit:read), an expiry and revocation, made, listed and revoked with `yarn agent-keys`; the shared `CTA_INTERNAL_API_TOKEN` still works as an all-scopes admin key until retired; every internal route declares its scope and refuses with stable codes (`SCOPE_REQUIRED`, `KEY_EXPIRED`, `KEY_REVOKED`, ...) as problem details with an `x-correlation-id` on every answer; webhook subscriptions readable and changeable through the API with ETag versions, `If-Match` required (428 without it, 409 `VERSION_CONFLICT` when stale, CLI changes move the version too); `GET /internal/v1/audit` with key, action, outcome and time filters and cursor pages, one audit row per call and never bodies or secrets; in the app's command layer a preview returns an approval (argument hash, revision of the previewed records, expiry) that a confirm must carry back, and edited, expired or outdated proposals are refused (outdated ones come back as a fresh preview), with `CTA_COMMAND_ACTOR_LIMITS` checked at preview and again at the yes; OpenAPI in `docs/cta/internal-api.openapi.yaml`, guide in `docs/cta/guides/agent-keys.md` | Duet session |
| C18 | Product documents (COA, MSDS, spec sheets, certificates) | `cta/b27-product-documents` (stacked on C17) | PR open (#34) | done: Product document object (one record per version: product, type, lot for COAs, certificate, file, audience, valid until, reviewer and review time) and Documents used links from quotations and service cases through `POST /product-documents/manage`; submit says what is missing (a COA must name its lot), approval records the reviewer and a fingerprint of what was reviewed and supersedes the earlier approved version of the same product, type and lot; only approved, unexpired, customer-facing documents can be attached, anything else refused with a plain reason, and nothing is sent; buyer-pack and a "What a buyer can receive" view list the current set per product; a 05:35 IST run marks expired documents and the daily digest lists documents expiring in 30 days and stocked or quoted products with no COA or MSDS; guide in `docs/cta/guides/product-documents.md` | Duet session |
| C17 | Email campaigns and the CTA send cap | `cta/b26-campaigns` (stacked on C16) | PR open (#33) | done: Contact list (fixed list, or saved segment over country, tier, party type, tags and product interest, worked out again at send time), versioned Email template (plain text, merge fields, publish freezes it by hash, preview with a real contact flags empty merge fields, test sends only to CTA addresses in Campaign test recipients) and Email campaign (template version, list, ESP sender and send time, approved as one hash; any later change withdraws the approval) through `POST /campaigns/manage` and a 15-minute run; the engine now enforces INSTRUCTIONS §5 for every external email: 20 a day from the info@ addresses together in India time (the rest waits for the next day with a reason), ListClean Valid only, never a guessed address, never from mail@, all settings with these defaults; consent and unsubscribes rechecked at dispatch; every campaign email has a one-click List-Unsubscribe header and a footer link to the preference page; campaign report from provider events (accepted, delivered, bounced, complained, unsubscribed) that says opens are not measured; Email address source field on Person; guide in `docs/cta/guides/email-campaigns.md` | Duet session |
| C16 | Group buyers, buying roles, account health and tags | `cta/b25-account-hierarchy` (stacked on C15) | PR open (#32) | done: parent company on Company set through `POST /companies/parent`, which refuses loops and groups deeper than four levels (direct edits are checked daily and listed in the digest); `POST /companies/group-rollup` adds up open pipeline, won value in the last 12 months and open enquiries for a company and everything under it; Buying role object (decision maker, technical or QA, procurement, finance, user, influencer, other) per deal and person through `POST /opportunities/buying-roles`; account health from five weighted signals stored with its time, recomputed daily at 07:45 IST and on demand (`POST /companies/health`), with companies that fell into at-risk in the daily digest; Tags on Company; At-risk accounts and Group buyers views; app list reads now follow Twenty's 200-record pages; guide in `docs/cta/guides/account-hierarchy.md` | Duet session |
| C15 | Pipeline forecast, quotas, close reasons and stage gates | `cta/b24-pipeline-forecast` (stacked on C14) | PR open (#31) | done: deals carry a forecast category (from the stage, or the owner's override kept with who and when); closing a deal as won (Customer) or lost needs a reason from the CTA list, Other with a note; stage gates in the versioned opportunity rules (company before screening, amount and a quotation before Proposal; amount and close date before a COMMIT forecast); monthly quota per owner in `CTA_SALES_QUOTAS_INR`; the weekly report adds deal win rate by count and value, weighted pipeline, the month's forecast by category and quota attainment, each with its formula; `POST /opportunities/transition` and `/opportunities/forecast`, an "Open deals forecast" view; guide in `docs/cta/guides/pipeline-forecast.md` | Duet session |
| C14 | Website form and partner API enquiries | `cta/b23-web-lead-capture` (stacked on C13) | PR open (#30) | done: `POST /public/enquiries` (off by default) with honeypot, origin list, size cap and per-address and per-email limits in Postgres; `POST /internal/v1/enquiries` with the internal token; both become one enquiry (source Website or Partner API) through the mail classifier and duplicate check, with campaign fields and consent; guide in `docs/cta/guides/website-enquiries.md` | Duet session |
| C13 | Phase 2 plan | `cta/b22-phase-2-plan` (on main) | PR open (#29) | done: plan for C14 to C21 in the "Phase 2" section of `COMPLETION_PLAN.md`, with the rows each slice covers and the reasons for what is left out | Duet session |
| C12 | One-command start works again | `cta/b21-demo-start-fix` (on main) | PR open | done: the local start scripts make a payload key, so the engine (which runs in production mode) starts; checked end to end in a clean workspace with all 12 health checks passing | Duet session |
| C11 | Quiet CI in CTA's copy | `cta/b20-fork-ci-guard` | merged (#27) | done: Twenty's deploy, translation, catalogue-sync and dispatch jobs run only in twentyhq/twenty; large-runner jobs fall back to standard runners | Duet session |
| C10 | App install fix | `cta/b19-app-install-fix` | merged (#26) | done: valid select values, person WhatsApp field renamed so it installs on any Twenty server | Duet session |
| C9 | Real-mail classifier tuning | `cta/b18-real-mail-tuning` (on main) | merged (#25) | done: seller pitches, vendor bills and own-sample notices read as noise unless they ask CTA for a quote; review sheet for 50 real mails ready for Anish | Duet session |
| C8 | Erasure and key rotation | `cta/b17-erasure-key-rotation` (stacked on C7) | merged | done: erase by email/phone across engine tables, cancel waiting sends, keep opt-outs, encrypted erasure log with replay after restore, receipt re-encryption | Duet session |
| C7 | Signed webhooks | `cta/b16-signed-webhooks` (stacked on C6) | merged | done: per-subscription fan-out, Standard Webhooks signatures, rotation, retries, content and excluded-party filtering | Duet session |
| C6 | WhatsApp and SMS send | `cta/b15-messaging-send` (stacked on C5) | merged | done against fakes: WhatsApp Cloud, Twilio and Exotel senders behind the same gates as email, off by default | Duet session |
| C5 | Weekly manager report | `cta/b14-manager-reports` (stacked on C4) | merged | done: funnel, conversion, win/loss with reasons, open pipeline in INR at dated rates, load per owner; emailed to digest recipients | Duet session |
| C4 | Enquiry routing | `cta/b13-lead-routing` (stacked on C3) | merged | done: rules + least-loaded fallback, reason on every enquiry, manual owner kept, escalations to Anish | Duet session |
| C3 | Daily digest by email | `cta/b12-digest-email` (stacked on C2) | merged | done: digest emailed to CTA recipients through the send gate, off until configured | Duet session |
| C2 | Enquiry review kit | `cta/b11-enquiry-review-kit` (stacked on C1) | merged | done: collect (eml folder or read-only IMAP), review sheet, scorer, labelled set; product match by trade name | Duet session |
| C1 | Completion plan and baseline | `cta/b10-completion-plan` (stacked on B9) | merged | done: plan in `docs/cta/COMPLETION_PLAN.md`, expired test clock fixed, requirements map refreshed | Duet session |

Completion run on 11 December 2026: C1–C8 built in one continuous Duet session, PRs #17–#24; end state and what is left in `docs/cta/COMPLETION_PLAN.md`. On 11 December Anish had all 24 PRs (#1–#24, B0–C8) merged into `main` in order; draft markers in the rows above predate that. C9 starts the next phase on top of `main`.

Earlier per-milestone spend figures were agent estimates (too high); Anish reported the Console meter at $18.06 after B2.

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

## B1 Core CRM

Detail: `docs/cta/status/b1-core-crm.md` and ADR 0003 on the B1 branch. Consolidated tracking (this file, `requirements-to-tests.md`) stays on the B0 branch so milestone branches cut from the same base do not collide.

### What landed
- Twenty app `packages/twenty-apps/internal/cta-crm` (discovered by Twenty's app CI): Product, Enquiry (Lead), Quotation, Supplier quote, Contract manufacturing job, Activity, Stage transition, Merge audit; CTA fields on Company, Person, Opportunity; 12 relations.
- Commands as logic functions: convert enquiry exactly once (unique `sourceEnquiryKey` + compare-and-set), guarded enquiry / quotation / opportunity transitions with `expectedVersion`, required fields and stage history with rules version, merge companies or people with dry run and merge audit. Excluded-party guard returns `ESCALATION_REQUIRED` and changes nothing.
- CSV import for the four CTA sheets: header-alias presets, row validation (blank never clears), excluded rows skipped and not stored, idempotent apply, dry-run CLI.

### Tests run
| Check | Result |
|---|---|
| `yarn lint`, `yarn typecheck` | clean |
| `yarn test:unit` | 6 files, 30 tests pass |
| `yarn test` against live `twentycrm/twenty-app-dev:latest` (app installed with `twenty app apply`) | 4 tests pass: convert once under a race and on repeat; quotation transition needs complete fields and rejects a stale version; merge relinks an enquiry and writes the audit; import dry run, apply, re-apply with no duplicates |
| `yarn import:csv --check-crm` against the test server | dry-run report as expected (3 existing companies, 5 products and 5 quotes to create, 2 errors, 2 warnings, 1 excluded row) |

### Exit evidence (spec §12 milestone 1)
Lead conversion, merge, guarded deal transition: shown on a live server. Task: Twenty's standard Task object, unchanged. Authorized report and saved views: Twenty's built-in views and permissions; CTA-specific reports come in B6. Existing data survives migration: the app adds fields and objects only, and re-import is idempotent.

### Deviation recorded
Twenty's API has no multi-record transaction, so "convert in one transaction" is met by a unique key plus compare-and-set, converging on one opportunity under retries and races (ADR 0003).

## B2 Email and service (part 1: read-only Zoho Mail connector)

Branch `cta/b2-zoho-imap`, stacked on B0 because it extends `packages/twenty-cta`. Design: ADR 0004.

### What landed
- Migration 0002: `channel_connection.settings` and `credential_ref`, `cta.sync_cursor` with forced RLS, `cta.list_connections_to_sync` routing function.
- `imap-mail` connector: read-only IMAP session (EXAMINE, BODY.PEEK, refuses non-read-only folders, no mutating methods), per-folder UIDVALIDITY/UID cursor, Message-ID dedupe, TLS required outside local tests, Zoho .com/.in hosts.
- Normalization to `comm.message.received`: parsed headers, text (HTML converted, tracker URLs dropped), attachment metadata only, opaque thread subject.
- Worker: periodic mail sync per connection with failure isolation (a failing mailbox is marked degraded), and a publisher that delivers email events to the CTA app route `/s/enquiries/ingest`.
- CI: GreenMail service for the IMAP tests.

### Tests run
| Check | Result |
|---|---|
| `yarn lint`, `yarn typecheck` | clean |
| `yarn test` (Postgres 16 + GreenMail 2.1.3) | 17 files, 73 tests pass, including: 3 seeded messages stored once with no `\Seen` flag set on the server, incremental sync, UIDVALIDITY rebuild without duplicates, worker cycle with credential reference and failure isolation, app-route publisher retry |

## B2 Email and service (part 2: email enquiry ingest)

Branch `cta/b2-enquiry-ingest`, stacked on B1 (extends the CTA app). Detail: `docs/cta/status/b2-enquiry-ingest.md` on that branch.

- Rule-based, explainable classifier (ENQUIRY / CM_ENQUIRY / QTY_UNSTATED / PORTAL_BROADCAST / NOISE / ESCALATE) with source, product, spec, kg and destination extraction. This is the baseline the B3 LLM parser must beat.
- `ingest-email-enquiry` route: one enquiry per email, 7-day duplicate window, contact linking, noise dropped, excluded-party mail stored as an escalation marker only, never a reply.
- Fix carried on B1: commands accept HTTP route payloads.
- Tests: app 46 unit + 7 live-server integration tests pass.
- **End-to-end demo** (GreenMail → CTA worker → app route → Enquiry): enquiry created as ENQUIRY, 2000 kg, Rotterdam, sender linked; mail server flags unchanged. Script: session output `b2-email/e2e-demo-mail-to-enquiry.ts`.

### Not done in B2 (moved to a later slice)
Shared inbox and cases with SLA (Twenty now ships inbox thread objects and a messaging-provider app API, which is the likely route), outbound send through Zoho SMTP, the `EmailProvider` interface with ZeptoMail/SES adapters, suppression and preference centre, and receipt payload encryption. All are needed before any live send; sends remain impossible today because no send path exists.

## B3 Managed AI (part 1: gateway, ledger, LLM enquiry parser)

Branch `cta/b3-ai-gateway`, stacked on `cta/b2-zoho-imap`. Design: ADR 0005.

### What landed
- Migration 0003: `cta.ai_budget` and `cta.ai_usage_ledger` with forced RLS.
- Anthropic Messages adapter (transient vs terminal vs refusal errors; no content in errors or logs).
- Gateway: global and per-task kill switches, excluded-party guard before any model call, operator-configured prices (none hard-coded), atomic monthly budget reservation, one retry on transient errors only, schema-validated output, ledger row per run with model, prompt version, tokens, cost, attempts and request ID.
- `enquiry-parse-v1` task (Sonnet role): classification, buyer, country, product, spec, quantity + unit, destination, confidence, evidence; email treated as untrusted data.
- Worker: email events get `data.aiParse` before delivery to the app; AI off or failing still delivers the event.

### Tests run
| Check | Result |
|---|---|
| `yarn lint`, `yarn typecheck` | clean |
| `yarn test` (Postgres 16 + GreenMail) | 19 files, 83 tests pass, including: success recorded with cost; switches and missing price block calls; excluded party never sent; no budget or over budget denied; five concurrent runs admitted exactly to the budget; transient retry, exhaustion and refusal recorded; invalid output rejected with cost kept; enrichment publishes with and without AI |

## B3 Managed AI (hourly run 1 slices)

- **Follow-up ranking** (app, `cta/b3-ai-enquiry-parse`): rule-based recency × value × tier score with reasons, written daily (08:00 IST cron and `POST /s/quotations/follow-ups`) onto each sent quotation (`followUpScore`, `followUpReason`). Past-validity quotes are flagged; operator FX rates value non-INR quotes.
- **Quote drafting** (app): `draft-quotation` creates a DRAFT only: median of recent INR supplier quotes (120-day window, else latest 3, flagged) plus margin (default 15%, assumption), optional FX conversion, MOQ from the product, Incoterm place from the enquiry, 15-day validity, and the price basis on `draftBasis`. Refuses escalations, missing product, quotes or FX rate.
- **Budget administration** (`twenty-cta`, `cta/b3-ai-gateway`): `yarn ai:budget set|report`, setting the monthly limit and reporting spend by task and model with open reservations.
- Tests: app 59 unit + 10 live-server integration pass; `twenty-cta` 85 pass.

## B3 Managed AI (large run 2 slices)

- **Daily digest** (app, PR #7): `daily-digest` (08:15 IST cron, `POST /s/digest/daily`) writes one Twenty note per day: escalations for Anish (title only), new enquiries in the last 24 h by classification, top follow-ups, drafts waiting. Re-runs refresh the same note. Emailing it waits for an outbound send path.
- **Company summaries** (`twenty-cta`, PR #6; fields in the app, PR #7): `record-summary-v1` via the gateway, daily worker job over recently changed companies. Writes `aiSummary`, `aiSummaryAt` and `aiSummarySource` (model, prompt version, run ID, cited record IDs, with any citation not in the provided records dropped). Excluded-party companies are never sent.
- A live check against Twenty caught that it refuses nested one-to-many queries; quotations are now fetched in a second query.
- Tests: app 61 unit + 11 live-server integration pass; `twenty-cta` 87 pass (+1 opt-in live Twenty check, passed locally).

## B3 evaluation suite (large run 3)
- App: synthetic labelled set v1 (40 emails, all six classes) with gates of ≥ 90% overall accuracy and zero missed escalations. The rule-based classifier scores 40/40, but I wrote both the rules and the set, so this is a regression baseline only. The real gate is Anish's review of 50 real enquiries.
- `twenty-cta`: `yarn ai:eval --dataset <file> --workspace <id>` scores `enquiry-parse` through the gateway (budgeted, ledgered) with the spec §8.4 gates: ≥ 99% schema-valid, ≥ 90% accuracy, zero escalation misses.

## B4 Messaging and calls (large run 3)
Branch `cta/b4-messaging`, stacked on `cta/b3-ai-gateway`.
- Fix: outbox events from one transaction were published in random ID order (all rows had the same `now()`). They now keep insertion order (`clock_timestamp()`), with a regression test.
- Ingress: adapters receive the query string and non-secret connection settings; GET on a webhook URL answers provider subscription challenges.
- Meta WhatsApp inbound: `X-Hub-Signature-256` over raw bytes, `hub.challenge` with an env-referenced verify token, dedupe on message and status IDs, delivery statuses, 24-hour service window on each message, STOP/START → `comm.consent.changed`.
- Twilio SMS inbound: `X-Twilio-Signature` (verified against Twilio's documented example), account check, inbound and status callbacks, STOP/START consent.
- Sending, templates, media, Exotel and voice are not built; sandbox accounts are needed first.
- Tests: `twenty-cta` 102 pass (+1 opt-in live check).

## B4 additions (large run 4)
- Exotel SMS inbound (India): callback URL token (Exotel does not sign callbacks; also restrict the route to Exotel IPs at the proxy), inbound and status callbacks, STOP/START consent, and `failed-dnd` (NCPR register) recorded as a marketing opt-out. Configure Exotel callbacks as POST.
- Consent ledger (migration 0004): append-only `cta.consent_event` (forced RLS), idempotent on event ID, written by the worker before any event is published. Contact points normalised per channel (E.164 with India default; email lowercased), so an SMS STOP does not silence WhatsApp.
- `checkContactEligibility`: allow/deny with reason, policy version and timestamp; latest event per purpose bucket (`all` and the requested purpose), an opt-out in either denies. START restores a global opt-out but not a DND marketing block. To be called by every future send at dispatch.
- Tests: `twenty-cta` 112 pass (+1 opt-in live check).

## B6 Sales and service depth (large run 4)
Branch `cta/b6-sales-depth`, PR #9. Detail: `docs/cta/status/b6-sales-depth.md` on that branch.
- `record-supplier-quote` (`POST /s/supplier-quotes`): purchase agents write supplier quotes once per `sourceReference`, with supplier and product find-or-create, per-kg conversion and excluded-party escalation (INSTRUCTIONS M6 exit path).
- Quotation approval: `PENDING_APPROVAL` / `APPROVED`, approver ≠ submitter, approval bound to a terms hash, WON freezes the accepted terms.
- Tests: app 70 unit + 13 live-server integration pass.

## B6 additions (large runs 5 and 6)
- Quote approval threshold as an app setting (`CTA_QUOTE_APPROVAL_THRESHOLD_INR`, default 0 = every quote needs approval) with FX rates (`CTA_FX_RATES_TO_INR`).
- Read-only agent access through Twenty's MCP server: setup script and guide (`docs/cta/guides/read-only-agent-access.md`). Probe result: Twenty lists update/delete tools for attachment, calendarEventTarget, callRecording and messageThreadTarget for a read-only key, but every call is refused (FORBIDDEN) and a real attachment was unchanged. The script re-probes on every run and revokes the key if any write is accepted. All test and probe keys on the local server are revoked.
- ERP order handoff: Order request object; one PENDING request per won quotation revision from the frozen terms, idempotent on `quotation:<id>:rev:<n>`.
- Tests: app 77 unit + 14 live-server integration pass.

## Laptop run (7 December 2026)

### Housekeeping
- Both stacks were already linear in git; PR bases now point at the branch below each one (#2/#3 → `claude/project-thread-4mwbe2`, #4 → B0, #5 → B1, #6 → `cta/b2-zoho-imap`, #7 → `cta/b2-enquiry-ingest`, #8 → `cta/b3-ai-gateway`, #9 → `cta/b3-ai-enquiry-parse`), so each PR shows only its own diff.
- `.github/workflows/ci-cta.yaml` committed with git (blocker 1a resolved) on `claude/project-thread-4mwbe2` and merged forward into every branch. It runs on every pull request, including stacked ones that Twenty's own app CI skips: `twenty-cta` lint, typecheck, unit and integration tests on Postgres 16 + GreenMail; the CTA app's lint, typecheck and unit tests; TruffleHog on commits since `main`.
- Local toolchain: Node 26.14, Yarn 4.18.1 from the repo, Postgres 16 from portable binaries. No Docker Desktop or Java on the laptop, so GreenMail and live-Twenty tests run only in CI.

### B2 part 3: send path, suppression, preference centre, receipt encryption
Branch `cta/b2-email-send`, stacked on `cta/b4-messaging`. Design: ADR 0006.
- Migration 0005: `inbound_receipt.payload_key_id`, `cta.suppression`, `cta.delivery_attempt` (forced RLS), routing function for due sends.
- Receipt payloads encrypted with AES-256-GCM (keyring, row-bound associated data); production refuses to start without a key.
- `EmailProvider` with SMTP (Zoho mailboxes), ZeptoMail and SES (SigV4) adapters; `ses-events` adapter for SNS bounce, complaint and delivery feedback.
- Dispatcher with spec §5.2 gates (global and per-sender switches off by default, ESP-only marketing, suppression, consent, 20/day cap per sender on the IST day, test-recipient allowlist), retry only before acceptance, `needs_reconciliation` otherwise, status history and `comm.delivery.changed` events.
- RFC 8058 one-click unsubscribe and a preference centre on the ingress; internal queue and status API.

| Check | Result |
|---|---|
| `yarn lint`, `yarn typecheck` | clean |
| `yarn test:unit` | 30 files pass (adds cipher, SigV4 test vector, SMTP against an in-process server, ZeptoMail/SES request mapping, SNS signature) |
| `yarn test:integration` (local Postgres 16) | 70 pass, 6 skipped; the GreenMail IMAP file needs Docker or Java and runs in CI |

### B2 part 4: shared inbox, cases and SLA (app)
Branch `cta/b2-cases-sla`, stacked on `cta/b6-sales-depth`. Detail: `docs/cta/status/b2-cases-sla.md` on that branch.
- Case object with queues (INTAKE for unknown senders, SALES, SERVICE, ACCOUNTS), priority, category, assignee and SLA fields; `open-case` (one case per source message), `transition-case` (assignee required, pause only while waiting on the customer, resolution code, reopen with reason) and `check-case-slas` (every 15 minutes, breaches marked once, escalation stamped).
- Business-hours clock on IST, Monday–Saturday 09:30–18:30 (assumption), holidays from an application variable.
- Views: Service inbox, Case intake, SLA breached.
- Tests: app lint and typecheck clean, 87 unit tests pass; a live-server test (intake → closed) is written and runs in Twenty's app CI.

### B5 Telegram and WeChat
Branch `cta/b5-telegram-wechat`, stacked on `cta/b2-email-send`. Design: ADR 0007.
- Telegram bot adapter (standard and business), Bot API send client, business reply-window check.
- WeChat Official Account adapter (safe mode only, account binding, safe XML, consent on subscribe/unsubscribe, 48-hour window marker).
- WeCom Customer Service callback adapter and `kf/sync_msg` page client.
- Contract: provider acknowledgement body, settings passed to normalize and challenges, Telegram and WeChat contact points in the consent ledger.

| Check | Result |
|---|---|
| `yarn lint`, `yarn typecheck` | clean |
| `yarn test` (local Postgres 16) | 148 pass, 6 skipped; only the GreenMail IMAP file fails locally (no Docker or Java), it runs in CI |

### B6 part 2: sequences, renewals, ERP handoff (app)
Branch `cta/b6-workflows-erp`, stacked on `cta/b2-cases-sla`. Design: ADR 0008 and `docs/cta/status/b6-workflows-erp.md` on that branch.
- Visual versioned workflows come from Twenty's native engine; CTA adds deterministic sequences (versioned, hash-frozen, forward-only branches, stop on reply / conversion / changed definition / manual), email steps queued through the twenty-cta gate (or manual tasks when not configured).
- `ErpAdapter` port with a CSV reference adapter (batched, formula-safe, re-downloadable), ERP decisions recorded once, renewal opportunities before the reorder cycle ends.
- Tests: app lint and typecheck clean, 97 unit tests pass; live-server tests written for Twenty's app CI.

### B7 Production rollout (plan and scripts)
Branch `cta/b7-production`, stacked on `cta/b5-telegram-wechat`.
- `docs/cta/deploy/DEPLOYMENT_PLAN.md`: Lightsail Mumbai recommendation, INR estimate (about ₹4,200–4,600 a month for the platform, prices to be verified), Anish's steps, install and update, security, monitoring, open decisions.
- `packages/twenty-cta/Dockerfile`, `deploy/docker-compose.prod.yml` (Caddy, Twenty server and worker, Postgres 16, Redis, CTA migrator, ingress and worker; only 80/443 published), `deploy/Caddyfile` (HTTPS, HSTS, `/internal/*` refused), `deploy/prod.env.example` (every live switch off).
- `deploy/scripts/backup.sh` (pg_dump → age → bucket, 30-day retention), `restore-drill.sh` (throwaway Postgres, checks, evidence file), `smoke-check.sh`.
- CI job `deploy-config`: builds the CTA image, validates the compose file and Caddyfile, checks the scripts.
- Release registry: deployment rows added.
- Not run on a host: no Docker on the laptop and no server yet. The restore-drill SQL checks were run against a local Postgres 16.

### B8 Command layer for non-technical owners
Branch `cta/b8-command-layer`: `cta/b7-production` with `cta/b6-workflows-erp` merged in, so engine and app sit together. Asked for by Anish on 7 December 2026 ("make all the CRM functions easy to use on command").
- Review of every B0–B7 function from the owner's point of view: `docs/cta/b8-command-review.md`. Design: ADR 0009. Owner guide: `docs/cta/guides/talk-to-your-crm.md`.
- twenty-cta: AI tasks `command-plan-v1` (routine model) and `document-extract-v1` (drafting model, images and PDFs), attachment support in the Anthropic adapter, internal routes for command planning, document reading, AI spend and manual suppression; the ingress builds the gateway when AI is on.
- CTA app: `src/command/` (23-command registry over the existing domain commands, name resolution that offers choices instead of guessing, argument re-validation including "2.5 lakh", AI planner with a deterministic rule planner and menu fallback, preview / yes / no / 30-minute expiry, one question at a time, undo for things just added, excluded-party refusal before any AI call), the `Command` log object, `crm-command` logic function (HTTP route and AI tool), "CTA Assistant" agent, "Talk to CRM" command-menu item and side-panel chat component, CSV import and photo/PDF reading through the same flow.
- Evaluation: 61 synthetic owner commands (CTA herbal-extract examples, two excluded-party refusals, three unsupported requests). The rules planner scores 100% safe refusals and at least 95% correct command and fields. I wrote both the rules and the set, so this is a regression gate; the same set should be run against the AI planner once a key exists.

| Check | Result |
|---|---|
| app `yarn lint`, `yarn typecheck` | clean |
| app `yarn test:unit` | 24 files, 114 pass |
| twenty-cta `yarn test` (local Postgres 16) | 151 pass, 6 skipped; GreenMail file runs in CI |
| Panel in a running Twenty, live AI planning | not run: needs Docker (B9) and an Anthropic key |

### B9 Open and verify locally
Branch `cta/b9-local-dashboard`, stacked on B8. Asked for by Anish on 7 December 2026 ("setup the application dashboard for opening and verifying its functionality").
- `packages/twenty-cta/scripts/start-local.ps1` and `start-local.sh`: check Docker, generate a local token into `deploy/.env.demo` (git-ignored), start `deploy/docker-compose.demo.yml` (Twenty dev image with its seeded workspace on localhost:2021, CTA engine on localhost:3010 with its own Postgres; email, AI and messaging off), install the CTA app with the Twenty CLI, load synthetic demo data (`yarn seed:demo`, refuses anything but localhost), open the browser.
- Engine: `GET /internal/v1/health` (switch states, adapters, counts; no payloads).
- App: "CRM health and demo" (Ctrl+K): one row per function (enquiry intake, conversion, quotes and approval, supplier quotes, email in/out, cases and SLA, messaging, sequences, ERP CSV, renewals, command panel, agents and MCP) with a status light, last check time, "Run check" (read-only self-test), "Try it" (sample command through the command panel) and "Open screen". `crm-health` logic function behind it.
- Guide: `docs/cta/guides/open-and-verify.md` (screenshots after the first run).
- Tests: health checks run against demo data and write nothing; engine health route test. The start script was run on this laptop and stops with the plain "Docker Desktop is not installed" message; the full run waits on Docker.

## Completion run (11 December 2026)

One continuous run in a Claude Duet cloud session, following `docs/cta/COMPLETION_PLAN.md` (slices C1–C8). Not on the Console meter.

### C1 Completion plan and baseline
Branch `cta/b10-completion-plan`, stacked on `cta/b9-local-dashboard`.
- `docs/cta/COMPLETION_PLAN.md`: where the build stood, what "complete" means, slices C1–C8, out-of-scope list.
- Fix: the dispatch test pinned its clock to 7 December 2026. The dispatcher's due check takes the later of the injected clock and the database clock, so once that date passed a retried send became due again and the test failed. The test clock now runs a minute ahead of real time; the IST-midnight check keeps its own fixed date. Production behaviour is unchanged.
- `requirements-to-tests.md`: eight rows that still said `planned` now point at the tests B2–B6 added (sequences, SLA clock, sender profiles, renewals, contact points, CSV import).

| Check | Result |
|---|---|
| twenty-cta `yarn lint`, `yarn typecheck` | clean |
| twenty-cta `yarn test` (Postgres 16 + GreenMail 2.1.3 in Docker) | 38 files, 157 pass, 1 skipped (opt-in live Twenty check). GreenMail ran locally for the first time |
| app `yarn lint`, `yarn typecheck`, `yarn test:unit` | clean; 25 files, 117 pass |

### C2 Enquiry review kit (M2 exit gate)
Branch `cta/b11-enquiry-review-kit`. Guide: `docs/cta/guides/review-real-enquiries.md`.
- twenty-cta `yarn review:collect`: about N most recent emails from a folder of Zoho `.eml` exports or from the mailbox through the read-only IMAP session (EXAMINE, BODY.PEEK). Excluded-party mail becomes a withheld marker with no sender, subject or text.
- App `yarn review:sheet`: runs the rule classifier (optionally with a product catalogue CSV) and writes a formula-safe review CSV with blank `correct_*` columns.
- App `yarn review:score`: blank means agree; scores classification, product and kg accuracy, missed and false escalations, a confusion table and PASS / NOT YET against ≥ 90 % and zero missed escalations; writes a labelled set for `yarn ai:eval` (withheld cases left out so they never reach a model).
- Fix found while building it: the classifier matched a product only by the first word of its botanical name, so "curcumin" never matched a product with botanical "Curcuma longa". It now matches the trade name or the botanical.

| Check | Result |
|---|---|
| twenty-cta lint, typecheck; `yarn test` (Postgres 16 + GreenMail) | clean; new file proves the collector leaves every `\Seen` flag unset and withholds excluded-party mail |
| app lint, typecheck, `yarn test:unit` | clean; 26 files, 123 pass |
| Round trip `.eml` → sample → sheet → score → labelled set | run by hand on synthetic mail: PASS report and labelled set as expected |

### C3 Daily digest by email (M5)
Branch `cta/b12-digest-email`.
- The 08:15 IST digest still writes its note, and now also queues one plain-text email per recipient per day (`digest:<date>:<address>`, so re-runs never send twice) through the twenty-cta internal API. Every dispatch gate still applies there: global and per-sender switches (off by default), suppression, consent and the 20/day cap.
- New application variables: `CTA_DIGEST_RECIPIENTS` (comma-separated; only `centraltradeagency.com` / `.co.in` addresses are accepted, anything else is refused and reported) and `CTA_DIGEST_SENDER_CONNECTION_ID` (for example the info@ sender). Both empty by default, so nothing is queued.
- To turn it on, Anish sets the two variables, creates the sender connection in twenty-cta, and switches that sender's live send on (with `CTA_OUTBOUND_TEST_RECIPIENT_DOMAINS=centraltradeagency.co.in` for the first week if he wants a fence).

| Check | Result |
|---|---|
| app lint, typecheck, `yarn test:unit` | clean; 27 files, 127 pass (new: recipient fence, one send per day, plain text, sender connection) |

### C4 Enquiry routing (spec R-2.2-2)
Branch `cta/b13-lead-routing`. Guide: `docs/cta/guides/enquiry-routing.md`.
- Enquiry fields "Assigned to", "Why assigned", "Assigned at"; view "Unassigned enquiries".
- `route-enquiries` (every 10 minutes and `POST /s/enquiries/route`): ordered rules on classification, source, buyer tier, product keywords and destination; owner active and below `maxOpen`; otherwise the least-loaded active owner; otherwise left unassigned with the reason. Escalations always go to Anish. A hand-set owner is never overwritten; duplicates are not routed.
- Rules come from the `CTA_ROUTING_RULES` application variable (JSON); empty means nothing is assigned, and an invalid value is reported with every mistake listed.

| Check | Result |
|---|---|
| app lint, typecheck, `yarn test:unit` | clean; 28 files, 132 pass |

### C5 Weekly manager report (spec R-1-1, AC-16)
Branch `cta/b14-manager-reports`.
- `weekly-report` (Monday 08:30 IST and `POST /s/reports/weekly`) writes the note "CTA weekly report to <date>": enquiries received in the last 7 days by source and classification with escalations and duplicates; conversion of enquiries received 8–37 days ago (disqualified, duplicate and escalated left out); quotations sent, won, lost and expired this week with INR values and lost reasons; open pipeline (awaiting approval, approved, sent) by status in INR; open enquiries per owner.
- Non-INR quotes are valued at `CTA_FX_RATES_TO_INR` and the note states the rates and the date; quotes with no price, quantity or rate are counted and named as not valued, never guessed.
- The same report is emailed to `CTA_DIGEST_RECIPIENTS` (CTA addresses only) with send key `weekly-report:<date>:<address>`.

| Check | Result |
|---|---|
| app lint, typecheck, `yarn test:unit` | clean; 29 files, 136 pass |

### C6 WhatsApp and SMS send (spec §6.4, §6.5; AC-08, AC-09 send side)
Branch `cta/b15-messaging-send`.
- Migration 0006: `cta.message_attempt` (forced RLS, E.164 recipient check, text or template required, idempotent per logical send) and a routing function for due messages.
- Senders: Meta WhatsApp Cloud API (template with body parameters, or text), Twilio Messages (form post, idempotency key, status callback), Exotel SMS (DLT entity and template IDs). Secrets only from the connection's credential reference.
- Dispatcher gates, in order: global switch `CTA_OUTBOUND_MESSAGING_ENABLED` (off), sender adapter must match the channel, per-sender `live_send_enabled` (off), connection state, test-number fence `CTA_OUTBOUND_TEST_RECIPIENT_PHONES`, WhatsApp free text only inside the 24 h service window and never for marketing, SMS to +91 needs a DLT template ID, consent ledger per channel (an SMS STOP does not silence WhatsApp and the reverse), promotional messages to +91 only 10:00–21:00 IST (deferred otherwise), 20/day cap per sender. Unknown outcomes go to reconciliation, never retried.
- Internal API `POST /internal/v1/channel-messages` and `GET /internal/v1/message-attempts/<id>`; health shows message states and the messaging switch. The worker runs the message dispatch cycle after email.
- Not built: media messages, voice. Live use needs Anish's accounts and approved templates (blocker 7).

| Check | Result |
|---|---|
| twenty-cta lint, typecheck; `yarn test` (Postgres 16 + GreenMail) | clean; 42 files, 172 pass, 1 skipped (new: sender mapping, dispatcher gates, internal routes) |

### C7 Signed outbound webhooks (spec R-5.3-2)
Branch `cta/b16-signed-webhooks`. Guide: `docs/cta/guides/webhooks.md`.
- Migration 0007: `cta.webhook_subscription` and `cta.webhook_delivery` (forced RLS; one delivery per subscription and event, so a failing receiver never holds up another or the app route).
- The outbox relay fans each event out to active subscriptions whose types match (exact, `prefix.*` or `*`); idempotent on the event ID. Message text, subjects and addresses are stripped unless the subscription includes content; events mentioning the excluded party are recorded as skipped and never sent.
- Delivery: Standard Webhooks headers (`webhook-id`, `webhook-timestamp`, `webhook-signature` with HMAC-SHA256), both signatures during a secret rotation, HTTPS only (optional host allowlist `CTA_WEBHOOK_ALLOWED_HOSTS`), no redirects, 10 s timeout, retries on 408/429/5xx up to 8 attempts, immediate stop on other 4xx. Secrets are `env:` references only.
- `yarn webhooks add|list|rotate|finish-rotation|disable|enable`.
- Record-level events (quotation won, company changed) use Twenty's built-in webhooks.

| Check | Result |
|---|---|
| twenty-cta lint, typecheck; `yarn test` | clean; 44 files, 181 pass, 1 skipped (new: signatures, rotation, filtering, retries, isolation against a local receiver) |

### C8 Erasure and key rotation (spec R-3-9, AC-17)
Branch `cta/b17-erasure-key-rotation`. Guide: `docs/cta/guides/erasure-and-keys.md`.
- Migration 0008: `inbound_receipt.erased_at`; message recipients may become `erased:<hash>`; `cta_app` may clear consent and suppression evidence (column grant only).
- `yarn data:erase`: one transaction per workspace erases an email address and phone number (every stored spelling) from receipts (decrypting to search), outbox events, webhook deliveries, email and message attempts; waiting sends to or about the person are cancelled. Consent and suppression rows keep their key so opt-outs still hold. Running it twice changes nothing.
- Erasure log: each request is appended to a JSONL file outside the database, identifiers encrypted with the payload key; `yarn data:replay-erasures` re-applies it after a restore. The deployment plan now says so.
- Key rotation: `yarn keys:reencrypt` moves receipts (and any plaintext ones) to the active key in batches; `yarn keys:report` shows rows per key.
- Not covered here: Twenty's own records (Person, Enquiry), which use Twenty's delete.

| Check | Result |
|---|---|
| twenty-cta lint, typecheck; `yarn test` | clean; 45 files, 185 pass, 1 skipped (new: erasure across tables and workspaces, opt-out kept, log replay, re-encryption then reading with only the new key) |

## Blockers

| # | Blocker | Needs | Impact |
|---|---|---|---|
| 1 | Resolved in large run 2: the Claude GitHub MCP Connector app is installed on the repo. All six branches were pushed commit by commit (same messages; remote SHAs differ from local) and draft PRs #2–#7 opened. | — | — |
| 1a | Resolved 7 December 2026: `ci-cta.yaml` pushed with git from the laptop. Was: the GitHub app has no Workflows permission: writing `.github/workflows/ci-cta.yaml` returns `failed to create tree: POST https://api.github.com/repos/anishrawthersm/cta-crm/git/trees: 403 Resource not accessible by integration []`. The two CI commits were pushed without that file. | Anish: grant the app Workflows (read and write), or add `ci-cta.yaml` by hand from the session outputs. | CTA CI (Postgres + GreenMail tests, secret scan, fork-image check) does not run on the PRs yet; Twenty's app CI still covers the CTA app. |
| 2 | Building the fork's Docker image needs `dl-cdn.alpinelinux.org`, which the sandbox network blocks. | Nothing from Anish for now: the CI job `local-stack` builds it on GitHub runners once a PR exists. | Local fresh-install check used the published `twentycrm/twenty:latest` image. |
| 3 | Node 26 (repo `.nvmrc`) is not installed in the sandbox; tests ran on Node 22, and the Twenty CLI ran in a `node:26` container. | Nothing: CI uses `.nvmrc`. | None expected. |
| 5 | Zoho Mail live access for mail@centraltradeagency.com is not configured. | Anish: enable IMAP for mail@ in Zoho, create an app-specific password and store it as `CTA_ZOHO_MAIL_COM_MAIN` on the host (never in chat or git). | The connector is verified only against GreenMail. |
| 6 | AI is off until configured. | Anish: on the worker host set `CTA_ANTHROPIC_API_KEY`, `CTA_AI_MODEL_PRICES` (from Anthropic's pricing page), `CTA_AI_DEFAULT_MONTHLY_BUDGET_USD`, then `CTA_AI_ENABLED=true`. | Enquiry parsing runs rule-based only. |
| 7 | No messaging sandboxes exist (Meta WhatsApp, Twilio, Exotel). | Anish: decide which channel matters first and create its sandbox or test account (Meta test number, Twilio trial, or Exotel trial). Credentials go on the server as `env:` references, never in chat. | B4 adapters are verified only against fixtures; sends stay unbuilt. |
| 8 | ERP target unknown. | Anish: which system should receive order requests (Tally, Zoho Books, another ERP, or a manual export)? | Order requests stay PENDING; no adapter built. |
| 10 | Docker Desktop is not installed on the laptop. | Anish: install Docker Desktop (admin approval and a restart). | The local demo, live-Twenty app tests and the restore drill cannot run on the laptop; CI covers the rest. |
| 9 | Deployment needs a host. | Anish: approve `docs/cta/deploy/DEPLOYMENT_PLAN.md`, create the Lightsail (or chosen) account and instance, DNS A record for crm.centraltradeagency.co.in, backup bucket and age key pair. | Nothing is deployed; scripts are validated in CI only. |
| 4 | The CTA sheets (Extract Price database v2, Raw Botanicals Price Database, Purchase Price Database, supplier contacts file) are not in the repo or session uploads. | Anish: export each sheet as CSV (with SA Rawther rows removed or left for the importer to skip) and upload them to a session, or say where the supplier contacts file lives on GitHub. | Import presets use common header spellings and synthetic fixtures; the first real run needs a look at the mapping report. |
