# Requirements-to-tests map

Every requirement in `docs/cta/spec/CRM_AI_Build_Specification.md` (the spec) and every acceptance test AC-01..AC-17 is listed here with the build milestone that delivers it (`docs/cta/BUILD_PLAN.md`) and the test that proves it. A test path means the test exists on the branch named in the Status column; `planned` means the test is not written yet and names its intended file. Paths are relative to `packages/twenty-cta/` unless they start with `packages/` or `.github/`.

Status values: `tested` (test exists and passes locally), `partial` (some cases tested, rest planned), `planned`, `upstream` (provided by Twenty core and covered by Twenty's own suites; CTA adds a test only where CTA code touches it), `out-of-scope` (excluded for CTA by INSTRUCTIONS.md, recorded with the reason).

Requirement IDs are `R-<spec section>-<n>`, numbered in the order the requirements appear in that section. Keep IDs stable; append new rows rather than renumbering.

## Acceptance tests (spec §13)

| AC | Requirement | Build | Test | Status |
|---|---|---|---|---|
| AC-01 | Tenant and field isolation: colliding external IDs, no cross-tenant read/search/export/stream/download/report/inference; restricted fields stay restricted | B0 (CTA tables), B1 (objects, fields), B3 (AI retrieval) | `src/platform/__tests__/tenant-isolation.integration-test.ts`; planned: `src/domain/__tests__/field-access.integration-test.ts`, `src/ai/__tests__/retrieval-isolation.spec.ts` | partial (B0) |
| AC-02 | Lead converts once; versioned transition rules; quote approval freezes revision; repeated ERP request has one outcome; links and audit survive merge | B1, B6 | `packages/twenty-apps/internal/cta-crm/src/domain/__tests__/convert-enquiry.spec.ts`, `transition-record.spec.ts`, `merge-records.spec.ts`, `quotation-approval.spec.ts`, `request-order.spec.ts`, `packages/twenty-apps/internal/cta-crm/src/__tests__/crm-commands.integration-test.ts` (convert once, approval bound to terms, frozen accepted terms, one order request on retry) | partial (B6: ERP acceptance planned) |
| AC-03 | Inbound reliability: duplicate, delayed, out-of-order, forged callbacks, worker crash, failed page commit → one correct timeline; cursor and replay inspectable | B0 (receipt + dedupe), B2 (cursors) | `src/ingress/__tests__/duplicate-webhook.integration-test.ts`, `src/platform/inbound/__tests__/receipt-processor.integration-test.ts`, `src/connectors/imap/__tests__/imap-sync.integration-test.ts` (cursor, rebuild, redelivery) | partial (B0, B2) |
| AC-04 | Ambiguous dispatch: timeout after possible acceptance, throttling, missed callback, outage → reconciliation; safe retry reuses key | B2 | `src/outbound/email/__tests__/email-dispatch.integration-test.ts` (refusal re-queued with backoff; unknown outcome → needs_reconciliation, never retried), `src/outbound/email/__tests__/email-providers.spec.ts` (connect failure retryable, 5xx unknown, 429 Retry-After); stale-dispatch sweep | partial (B2: email) |
| AC-05 | Consent and scheduling: revoke after schedule, STOP, edit after approval, quiet hours/holiday/DST → pending actions suppressed with reason | B2, B6 | `src/domain/consent/__tests__/consent-ledger.integration-test.ts` (opt-out after the fact denies, START vs DND precedence, future-dated events ignored); scheduling, quiet hours and DST planned | partial (B4) |
| AC-06 | Gmail and Graph threading, Sent reconciliation, history/cursor recovery, moved messages, shared-mailbox permissions, revoke | B2 (upstream sync for Farmicine later) | planned: `src/connectors/gmail/__tests__/*`, `src/connectors/graph/__tests__/*` | planned (upstream sync exists; CTA uses Zoho first) |
| AC-07 | Generic and campaign mail: UIDVALIDITY reset, ESP template send, unsubscribe, bounce/complaint suppression, headers, delivery vs tracking | B2 | `src/connectors/imap/__tests__/imap-sync.integration-test.ts` (UIDVALIDITY rebuild), `src/outbound/email/__tests__/email-dispatch.integration-test.ts` (one-click unsubscribe headers and POST, GET read-only, next send suppressed), `src/connectors/ses-events/__tests__/ses-events.adapter.spec.ts`, `src/outbound/email/__tests__/delivery-feedback.integration-test.ts` (hard bounce and complaint suppression, no regression), `src/outbound/email/__tests__/email-providers.spec.ts`; templates planned | partial (B2) |
| AC-08 | SMS/MMS two-way route, regional blockers, delivery events, opt-out, media limits, outbound-only limitation, duplicate STOP | B4 | `src/connectors/twilio-messaging/__tests__/twilio-messaging.adapter.spec.ts`, `src/connectors/exotel-sms/__tests__/exotel-sms.adapter.spec.ts` (inbound, STOP, DND); send side in `src/outbound/messaging/__tests__/message-dispatch.integration-test.ts` (DLT, consent per channel, promotional hours, cap, unknown outcome) and `messaging-senders.spec.ts`; media planned | partial (B4, C6) |
| AC-09 | WhatsApp with/without phone, service window, templates, media, quality block, status | B4 | `src/connectors/meta-whatsapp/__tests__/meta-whatsapp.adapter.spec.ts`, `meta-whatsapp-ingress.integration-test.ts`; send side in `src/outbound/messaging/__tests__/message-dispatch.integration-test.ts` (templates, 24 h service window, marketing by template only); quality block and media planned | partial (B4, C6) |
| AC-10 | Calls: queue, missed call, outbound, legs, transfer, replay, recording permission, playback, disposition | B4 | planned: `src/connectors/twilio-voice/__tests__/*`, `src/connectors/exotel-voice/__tests__/*` | planned |
| AC-11 | Telegram: standard + business bot, windows, duplicate/expired update, media, groups, linking; data kept out of AI by default | B5 | `src/connectors/telegram/__tests__/telegram-bot.adapter.spec.ts` (secret token, update_id dedupe, authorized groups, /start link token, STOP, business connection rights and reply window, deletions, retry_after, AI flag off); media and live bot planned | partial (B5) |
| AC-12 | WeChat/WeCom: secure challenge, scoped OpenID, reply eligibility, cursor recovery, handoff, employee confirmation, mismatched corp | B5 | `src/connectors/wechat/__tests__/wechat.adapters.spec.ts` (challenge, safe-mode signature, account binding, stale timestamp, unsafe XML refused, scoped OpenID, WeCom echo and callback → sync request, kf/sync_msg page and errors), `src/connectors/wechat/__tests__/wechat-ingress.integration-test.ts` (ingress "success" ack, duplicate stored once, unsubscribe → opt-out); send_msg, handoff, employee confirmation planned | partial (B5) |
| AC-13 | Calendar/contacts: recurrence exception, update, cancel, private events, conflicts, gap recovery, contact delete | B2 (upstream for Google/Microsoft) | upstream; planned CTA wrapper: `src/connectors/calendar/__tests__/*` | upstream |
| AC-14 | Sequence stops on reply/opt-out/conversion; in-flight workflow pinned; SLA business hours, priority, transfer, concurrent agents | B2 (SLA), B6 (workflows) | `packages/twenty-apps/internal/cta-crm/src/domain/__tests__/sequences.spec.ts` (stops on reply, conversion, changed definition and manual stop; enrollments pinned to the published version), `packages/twenty-apps/internal/cta-crm/src/domain/__tests__/sla-clock.spec.ts` and `packages/twenty-apps/internal/cta-crm/src/domain/__tests__/service-case.spec.ts` (business hours, holidays, priority, assignment, pause only while waiting on the customer); concurrent agents and visual-workflow pinning are upstream Twenty | partial (B2, B6) |
| AC-15 | AI traceability, approval replay/stale rejection, budget concurrency, disallowed data, deleted citation, refusal, fallback, partial, manual continuity, eval thresholds | B3 | `src/ai/__tests__/ai-gateway.integration-test.ts` (traceability, budget concurrency, refusal, transient fallback, invalid output, manual continuity), `src/ai/__tests__/anthropic-messages.provider.spec.ts`; planned: approvals, citations, evals | partial (B3) |
| AC-16 | Import reconciliation, preserved suppressions, forecast/funnel vs snapshots and dated FX, permissioned exports | B1 (import), B6 (reports) | `packages/twenty-apps/internal/cta-crm/src/import/__tests__/plan-import.spec.ts`, `packages/twenty-apps/internal/cta-crm/src/import/__tests__/import.integration-test.ts`; planned: suppressions, forecast, FX, permissioned exports | partial (B1) |
| AC-17 | Fresh setup, safe migration, accessibility, load, key rotation, disconnect, restore, erasure replay, monitoring, kill switches | B0 (fresh setup, migrations, readiness), B7 (rest) | `src/platform/database/__tests__/migrations.integration-test.ts`, `src/ingress/__tests__/readiness.integration-test.ts`, `scripts/check-local-stack.sh`, `deploy/scripts/restore-drill.sh` (restore into a throwaway Postgres, forced-RLS check, evidence file; runs where Docker exists), `deploy/scripts/smoke-check.sh`, `src/platform/crypto/__tests__/payload-cipher.spec.ts` (key rotation); kill switches default off in `deploy/prod.env.example`; load, a11y and erasure replay planned | partial (B7) |

## §1 Benchmark and design decisions

| ID | Requirement | Build | Test | Status |
|---|---|---|---|---|
| R-1-1 | Three daily surfaces: seller work queue + pipeline, agent shared inbox + ticket queue, manager drillable reports | B1, B2, B6 | `packages/twenty-apps/internal/cta-crm/src/domain/__tests__/weekly-report.spec.ts` (manager report: funnel, conversion, win/loss, pipeline, load per owner); seller queue and agent inbox are the existing views; e2e screens planned | partial (C5) |
| R-1-2 | Shallow navigation, record side panel, link to full record keeping filters | B1 | upstream (Twenty record side panel) | upstream |
| R-1-3 | Document the reason for each imported product pattern | B0 | doc: `docs/cta/adr/` (no test) | planned |

## §2.1 Identity and workspace

| ID | Requirement | Build | Test | Status |
|---|---|---|---|---|
| R-2.1-1 | Model tenant, legal entity, brand, workspace, team, territory, queue, user, service principal, portal user; spec roles; independent visibility, field, action and delegated scope | B1 (workspace = tenant per ADR 0001), B6 | planned: `src/domain/identity/__tests__/roles.integration-test.ts` | planned |
| R-2.1-2 | Onboarding, workspace switching, global search, views, filters, bulk ops, notifications, mentions, assignment, exports, activity feeds, keyboard navigation | — | upstream | upstream |
| R-2.1-3 | List, board, calendar, record views; quick create; mobile layouts; keyboard/screen-reader deal moves | B1 | upstream; planned: `packages/twenty-e2e-testing` a11y check for CTA pipelines | upstream |
| R-2.1-4 | Admin schema/layout config, pipelines, assignment, locales, business hours, holidays, currencies, budgets, sandboxes; IANA zones for rules, UTC instants | B1, B2 | `packages/twenty-apps/internal/cta-crm/src/domain/__tests__/sla-clock.spec.ts` (IST business hours, holidays from an application variable); budgets in `src/ai/__tests__/ai-budget.integration-test.ts`; schema, layout and locale configuration are upstream Twenty | partial (B2, B3) |
| R-2.1-5 | Publish configuration with immutable version and change preview | B6 | planned: `src/platform/config/__tests__/config-version.integration-test.ts` | planned |
| R-2.1-6 | Custom objects and typed fields with stable API keys, permissions, validation, relations, indexes, import mapping, audit | B1 | `packages/twenty-apps/internal/cta-crm/src/__tests__/global-setup.ts` (app installs on a live server before every integration run) | tested (B1) |
| R-2.1-7 | Preview formula/validation changes; dependency tracking before retiring a field; definition version resolvable for pending jobs | B6 | planned | planned |

## §2.2 Sales and customer success

| ID | Requirement | Build | Test | Status |
|---|---|---|---|---|
| R-2.2-1 | Lead capture from forms, imports, connectors, API, inbox; source, attribution, consent, owner, status, qualification | B1, B2, C14 | `src/domain/lead-capture/__tests__/web-enquiry.spec.ts` (validation, honeypot, rate-limit decisions, attribution), `src/ingress/__tests__/lead-capture-routes.integration-test.ts` (form and API post accepted once, spam, origin, size and rate limits refused with a reason, switched off, duplicate, consent into the ledger), `packages/twenty-apps/internal/cta-crm/src/domain/__tests__/ingest-web-enquiry.spec.ts` (one enquiry with source Website or Partner API, attribution and consent, same classifier and duplicate check as mail), `ingest-email-enquiry.spec.ts` (inbox), `lead-routing.spec.ts` (owner) | tested (C14) |
| R-2.2-2 | Explainable routing (territory, language, skills, hours, workload, round robin) with overrides | B6 | `packages/twenty-apps/internal/cta-crm/src/domain/__tests__/lead-routing.spec.ts` (ordered rules with reasons, capacity, inactive owners, least-loaded fallback, manual override kept); language, skills and working-hours routing planned | partial (C4) |
| R-2.2-3 | Lead conversion creates/links contact, account, optional opportunity in one transaction, once; preserves origin and identifiers | B1 | `packages/twenty-apps/internal/cta-crm/src/domain/__tests__/convert-enquiry.spec.ts`, `packages/twenty-apps/internal/cta-crm/src/__tests__/crm-commands.integration-test.ts` | tested (B1) |
| R-2.2-4 | Account hierarchy, relationship maps, buying roles, team ownership, tags, segments, health, history | B1, B6, C16 | `packages/twenty-apps/internal/cta-crm/src/domain/__tests__/account-hierarchy.spec.ts` (parent company refuses itself, loops at any depth and a fifth level with a reason; loops and over-deep groups from direct edits found; group labels; roll-up of open pipeline, won value in 12 months and open enquiries for a group and a region, hand-worked), `buying-roles.spec.ts` (role per deal and person, once only, COA approver and PO signer, missing key roles, one person with different roles on different deals), `account-health.spec.ts` (five weighted signals hand-worked, signals that do not apply left out, bands, freshness, band history and the digest's fell-into-at-risk list); tags and the At-risk accounts and Group buyers views proved by the manifest install; relationship maps beyond the hierarchy, team ownership and account history planned | partial (C16) |
| R-2.2-5 | Contact merge with field selection, audit, preserved external IDs; steward queue for ambiguous matches with verifier and evidence | B1 | `packages/twenty-apps/internal/cta-crm/src/domain/__tests__/merge-records.spec.ts`, `packages/twenty-apps/internal/cta-crm/src/__tests__/crm-commands.integration-test.ts`; steward queue planned | partial (B1) |
| R-2.2-6 | Pipelines, stage gates, participants, stage history, forecast category, quota, close reasons; multi-pipeline, multi-currency, snapshots | B1, B6, C15 | `packages/twenty-apps/internal/cta-crm/src/domain/__tests__/opportunity-pipeline.spec.ts` (stage gates, close reason required on win and loss with a plain refusal, Other needs a note, LOST kept in stage history under the rules version, reopen clears the close; forecast category from stage, owner override with who and when, COMMIT needs amount and close date), `pipeline-forecast.spec.ts` (multi-currency values at set FX, monthly quota per owner, attainment), `transition-record.spec.ts` (stage history, versions); participants, multiple pipelines and snapshots planned | partial (C15) |
| R-2.2-7 | Actions (transition, approve, reopen, win, lose) separate from field edits; record version enforced on transitions | B1 | `packages/twenty-apps/internal/cta-crm/src/domain/__tests__/transition-record.spec.ts`, `packages/twenty-apps/internal/cta-crm/src/__tests__/crm-commands.integration-test.ts` | tested (B1) |
| R-2.2-8 | Products, price books, line items, discounts, bundles, quote versions, approval, PDF preview, share link, expiry, signature callback, win handoff; freeze accepted revision | B1 (CTA Quotation), B6 | `packages/twenty-apps/internal/cta-crm/src/domain/__tests__/quotation-approval.spec.ts`, `quote-approval-threshold.spec.ts` (approval, threshold, freeze); price books, PDF, signature planned | partial (B6) |
| R-2.2-9 | Contracts, renewals, upsells, account plans, onboarding, CS tasks, health signals with definitions and freshness | B6, C16 | `packages/twenty-apps/internal/cta-crm/src/domain/__tests__/order-export.spec.ts` (renewal opportunity per accepted order inside the lead window), `account-health.spec.ts` (health signals with weights, definitions and the time they were computed); contracts and account plans planned | partial (C16) |
| R-2.2-10 | Idempotent ERP order request with stable quote/line IDs; pending/accepted/rejected/reconciliation; ERP summaries with freshness | B6 | `packages/twenty-apps/internal/cta-crm/src/domain/__tests__/request-order.spec.ts`, `packages/twenty-apps/internal/cta-crm/src/__tests__/crm-commands.integration-test.ts` (idempotent order request with stable quote and line IDs); ERP states beyond PENDING planned | partial (B6) |

## §2.3 Marketing and engagement

| ID | Requirement | Build | Test | Status |
|---|---|---|---|---|
| R-2.3-1 | Lists, dynamic segments, campaign members, attribution, forms, preference centre, templates, transactional notices, broadcasts, sequences | B2 (preference centre), B6 | planned: `src/domain/engagement/__tests__/*` | planned |
| R-2.3-2 | Verified identities, versioned templates, test recipients, real-rule preview, approval by policy; scope by budget, rate, purpose, consent, audience size | B2, B6 | planned | planned |
| R-2.3-3 | Single/scheduled sends, reply-all, forward, group email, merge-field validation, attachments, shared drafts | B2 | planned: `src/domain/messages/__tests__/compose.spec.ts` | planned |
| R-2.3-4 | Personal, transactional and bulk on distinct connection and sender profiles (CTA: bulk only through ESP, never Zoho mailboxes) | B2 | `src/outbound/email/__tests__/email-dispatch.integration-test.ts` (marketing only through an ESP connection, never a Zoho mailbox; per-sender switches and caps) | tested (B2) |
| R-2.3-5 | Channel actions only when connector exposes eligible route | B2 | planned: `src/contracts/__tests__/capability-manifest.spec.ts` | planned |
| R-2.3-6 | Sequence steps, delays, branches, approvals, stop rules; cancel on reply/opt-out/conversion; resume from current policy; audience snapshots rechecked per recipient | B6 | `packages/twenty-apps/internal/cta-crm/src/domain/__tests__/sequences.spec.ts` (steps, waits, branches, merge fields, stop rules, pinned versions); per-recipient consent rechecked at dispatch in `src/outbound/email/__tests__/email-dispatch.integration-test.ts` | tested (B6) |
| R-2.3-7 | Track review, delivery, response, unsubscribe; pixels are not evidence of a read | B2 | planned | planned |

## §2.4 Service and collaboration

| ID | Requirement | Build | Test | Status |
|---|---|---|---|---|
| R-2.4-1 | Multi-channel inbox: queues, assignment, collision alerts, notes, mentions, snippets, views, hours, context, status history | B2 | `packages/twenty-apps/internal/cta-crm/src/domain/__tests__/service-case.spec.ts` (queues, assignment, status history via stage transitions); views "Service inbox", "Case intake", "SLA breached" on `cta/b2-cases-sla`; collision alerts, notes, snippets are Twenty built-ins or planned | partial (B2) |
| R-2.4-2 | Link a thread to multiple records keeping channel, sender, participants, ownership; unknown contacts to intake queue; contact-wide timeline | B2 | `packages/twenty-apps/internal/cta-crm/src/domain/__tests__/service-case.spec.ts` (unknown senders → INTAKE queue); multi-record thread links planned | partial (B2) |
| R-2.4-3 | Cases with priority, category, SLA policy, calendars, escalation, transfer, reopen, timers, reason codes, parent-child, customer updates | B2 | `packages/twenty-apps/internal/cta-crm/src/domain/__tests__/service-case.spec.ts` (priority, category, SLA targets, escalation stamp, reopen with reason, resolution codes, one case per message); transfer command, parent-child and customer updates planned | partial (B2) |
| R-2.4-4 | Knowledge articles (versioned, reviewed, audience, expiry), portal, self-service forms, announcements, CSAT, analytics | B6 | planned | planned |
| R-2.4-5 | SLA clocks stop only where policy allows | B2 | `packages/twenty-apps/internal/cta-crm/src/domain/__tests__/sla-clock.spec.ts`, `packages/twenty-apps/internal/cta-crm/src/domain/__tests__/service-case.spec.ts` (clock pauses only while waiting on the customer; no breach accrues while paused) | tested (B2) |
| R-2.4-6 | Browser calling panel, screen pop, verification, transfers, notes, dispositions, voicemail, callbacks, supervisor views, missed-call flow | B4 | planned | planned |

## §2.5 Automation and work management

| ID | Requirement | Build | Test | Status |
|---|---|---|---|---|
| R-2.5-1 | Versioned visual workflow editor with listed node types; drafts, simulation, publish, pause, cancel, resume, copy, audit, run logs | B6 | upstream editor; planned: `src/domain/workflow/__tests__/*` | planned |
| R-2.5-2 | Typed rule spec with stable node IDs; cycle blocking; rate/execution caps; recursion protection | B6 | planned: `src/domain/workflow/__tests__/rule-spec.spec.ts` | planned |
| R-2.5-3 | Running instances pinned to published versions; migration preview | B6 | `packages/twenty-apps/internal/cta-crm/src/domain/__tests__/sequences.spec.ts` (revising a published sequence makes a new draft; running enrollments stay pinned); Twenty workflow runs are upstream | partial (B6) |
| R-2.5-4 | Working-hours schedules with explicit DST behaviour; explain passing conditions and blocking policy; deterministic rules for consent/approval/attribution/finance | B6 | planned | planned |

## §3 Data model and ownership

| ID | Requirement | Build | Test | Status |
|---|---|---|---|---|
| R-3-1 | Aggregates per domain table (Organization … AI) | B0 (InboundReceipt, OutboxEvent, ChannelConnection, idempotency), B1+ | B0: `src/platform/database/__tests__/migrations.integration-test.ts` | partial (B0) |
| R-3-2 | Immutable opaque IDs, tenant-aware FKs, timestamps, actor, source, optimistic version, deletion state | B0 (CTA tables) | `src/platform/__tests__/tenant-isolation.integration-test.ts` (tenant-aware FK case) | partial (B0) |
| R-3-3 | Money as fixed-precision decimal with currency and FX basis | B1 | `packages/twenty-apps/internal/cta-crm/src/import/__tests__/plan-import.spec.ts` (prices as integer micros with currency); FX basis planned | partial (B1) |
| R-3-4 | Event time, provider time and ingestion time stored separately | B0 | `src/platform/inbound/__tests__/receipt-processor.integration-test.ts` | tested (B0) |
| R-3-5 | External IDs scoped by tenant, connector account, resource type, provider ID | B0 (receipt dedupe scope), B2 | `src/platform/__tests__/tenant-isolation.integration-test.ts` (colliding IDs) | partial (B0) |
| R-3-6 | Normalized email and E.164 phone plus original; alias normalization only as duplicate hint; messenger ID scopes; shared numbers/mailboxes not mis-attached | B1, B2 | `src/domain/consent/__tests__/contact-point-key.spec.ts` (E.164 with India default, lowercased email, per-channel keys); duplicate hints and shared numbers planned | partial (B4) |
| R-3-7 | Channel-specific conversations, native thread keys, directional participants, typed associations; delivery truth as provider events; versioned bodies | B2 | planned | planned |
| R-3-8 | Append-only histories for stages, configs, policy decisions, audited actions | B1 | `packages/twenty-apps/internal/cta-crm/src/domain/__tests__/transition-record.spec.ts` (stage history with rules version); config and policy histories planned | partial (B1) |
| R-3-9 | Erasure propagates to search, analytics, caches, embeddings, storage; rerun after restore | B7 | `src/platform/governance/__tests__/erasure.integration-test.ts` (engine tables, workspace-scoped, opt-out kept, replay after restore from an encrypted log); Twenty records, search and embeddings are upstream | partial (C8) |
| R-3-10 | Authoritative source per entity/field; sync origin, external version, hash, mapping version; conflict strategies; loop prevention | B6 | planned | planned |

## §4 Platform architecture

| ID | Requirement | Build | Test | Status |
|---|---|---|---|---|
| R-4-1 | Stack and layout (mapped onto Twenty by ADR 0001; CTA package layout by ADR 0002) | B0 | doc: `docs/cta/adr/0001-*`, `0002-*` | tested (doc) |
| R-4-2 | Modules with private tables; independently deployable web, ingress, API, workers; fair worker capacity | B0 (separate ingress process + worker loop), B2+ | `src/ingress/__tests__/readiness.integration-test.ts`, `src/connectors/imap/__tests__/imap-sync.integration-test.ts` (worker failure isolation) | partial (B0, B2) |
| R-4-3 | PostgreSQL full-text/trigram search first, optional pgvector behind authorized retrieval | B1, B3 | upstream search; planned for CTA retrieval | planned |
| R-4-4 | Forced RLS on tenant tables; service identity neither owner nor BYPASSRLS; tenant context per transaction; tenant-aware FKs | B0 | `src/platform/__tests__/tenant-isolation.integration-test.ts` | tested (B0) |
| R-4-5 | Network deny, secret manager, KMS, private DB/storage, encryption, regional partitions, encrypted backups, tested restore | B7 | `docs/cta/deploy/DEPLOYMENT_PLAN.md`, `deploy/docker-compose.prod.yml` (only Caddy published, private network), `deploy/scripts/backup.sh` (age-encrypted, off-site), `deploy/scripts/restore-drill.sh`; KMS and regional partitions not needed for one VM | partial (B7: plan and scripts, not yet run on a host) |
| R-4-6 | Optimistic lock, tenant checks, validation, mutation and outbox insert in one transaction | B0 (receipt → outbox), B1 (domain commands) | `src/platform/inbound/__tests__/receipt-processor.integration-test.ts` | partial (B0) |
| R-4-7 | Durable side effects with idempotency or reconciliation; small state in orchestration history; replay verification | B0 (outbox relay), B2 | `src/platform/outbox/__tests__/outbox-relay.integration-test.ts` | partial (B0) |
| R-4-8 | `/api/v1` with OpenAPI, cursor pagination, projections, stable error codes, correlation IDs | B0 (conventions + RFC 9457 errors), B1 | `src/platform/http/__tests__/problem-details.spec.ts` | partial (B0) |
| R-4-9 | Idempotency-Key bound to tenant, principal, operation, request hash; replay returns previous result; conflict → 409 | B0 | `src/platform/idempotency/__tests__/idempotency.integration-test.ts` | tested (B0) |
| R-4-10 | ETags or version checks; service account scopes; event subscriptions; audit endpoints | B1, B6 | planned | planned |

## §5 Integration framework

| ID | Requirement | Build | Test | Status |
|---|---|---|---|---|
| R-5.1-1 | Versioned connector manifest with separate capabilities (region, account type, scopes, entitlements) and health screen | B0 (contract), B2 (UI) | `src/connectors/test-channel/__tests__/test-channel.adapter.spec.ts` (manifest shape) | partial (B0) |
| R-5.1-2 | One progress state per connection and capability from the spec list | B0 | `src/contracts/__tests__/connection-state.spec.ts` | tested (B0) |
| R-5.1-3 | Scoped credential, ownership and controlled test before live sends | B2 | `src/outbound/email/__tests__/email-dispatch.integration-test.ts` (global and per-sender switches off by default, connected sender required, test-recipient allowlist) | partial (B2: email) |
| R-5.1-4 | `ChannelAdapter` contract and typed companion interfaces | B0 | `src/connectors/test-channel/__tests__/test-channel.adapter.spec.ts` | tested (B0) |
| R-5.1-5 | Missing optional operation → `unsupported_capability` with setup guidance | B0 | `src/contracts/__tests__/channel-adapter.spec.ts` | tested (B0) |
| R-5.1-6 | Webhook intake: raw bytes for verification, connection resolved independently of tenant hints, signature check, size limit, persisted receipt, prompt ack, async processing | B0 | `src/ingress/__tests__/duplicate-webhook.integration-test.ts` | tested (B0) |
| R-5.1-7 | Dedupe by provider event ID + connection, else deterministic semantic key | B0 | `src/connectors/test-channel/__tests__/test-channel.adapter.spec.ts`, `src/ingress/__tests__/duplicate-webhook.integration-test.ts` | tested (B0) |
| R-5.1-8 | Checkpoint advances only after normalized data, dedupe and outbox writes commit | B0 | `src/platform/inbound/__tests__/receipt-processor.integration-test.ts` | tested (B0) |
| R-5.1-9 | Backfill, increments, renewals, gaps, quarantine, dead-letter replay, rebuild; replay processing only; external sends need explicit action | B0 (quarantine + replay of processing), B2 (sync) | `src/platform/inbound/__tests__/receipt-processor.integration-test.ts` (quarantine, replay), `src/connectors/imap/__tests__/imap-sync.integration-test.ts` (backfill, increments, rebuild) | partial (B0, B2) |
| R-5.2-1 | Delivery attempt state machine with independent dimensions and listed states; raw codes; late events never regress stronger evidence | B2 | `src/outbound/email/__tests__/email-dispatch.integration-test.ts` (status history), `src/outbound/email/__tests__/delivery-feedback.integration-test.ts` (late delivery after bounce does not regress) | tested (B2: email) |
| R-5.2-2 | Pre-dispatch checks (sender, policy, limits, consent, window) with rule version; unique logical send identity; provider idempotency | B2 | `src/outbound/email/__tests__/email-dispatch.integration-test.ts` (switches, ESP-only marketing, suppression, consent, daily cap; policy version recorded; one logical send ID sends once) | tested (B2: email) |
| R-5.2-3 | Rate limits and Retry-After with bounded backoff and jitter | B2 | `src/outbound/email/__tests__/email-dispatch.integration-test.ts`, `src/outbound/email/__tests__/email-providers.spec.ts` (429 Retry-After, bounded exponential backoff with jitter) | tested (B2: email) |
| R-5.2-4 | Timeout after possible acceptance → reconciliation; retries only with proof; opt-outs block and cancel | B2 | `src/outbound/email/__tests__/email-dispatch.integration-test.ts` (unknown outcome never retried; suppression and opt-out block at dispatch) | tested (B2: email) |
| R-5.3-1 | OAuth 2.0 code + PKCE + state, installation lifecycle, brokered secrets, rotation, scope validation, revocation, fenced token refresh | B2 (Zoho OAuth) | planned: `src/platform/oauth/__tests__/*` | planned |
| R-5.3-2 | OpenAPI, OAuth/PATs, signed outbound webhooks with event ID, timestamp, signature, schema version, rotation; capped retries; governed HTTP egress | B6 | `src/outbound/webhooks/__tests__/webhook-delivery.integration-test.ts`, `webhook-signature.spec.ts` (signed outbound webhooks with event ID, timestamp, signature, schema version, rotation, capped retries, governed egress); OpenAPI and PATs are upstream Twenty | partial (C7) |
| R-5.3-3 | Google/Microsoft calendar and contact sync, recurrence, conflicts, iCalendar | B2 | upstream (Twenty calendar sync) | upstream |
| R-5.3-4 | Import framework for other CRMs; ERP and app links declared `planned` until tested | B1 (CSV import), B6 | `packages/twenty-apps/internal/cta-crm/src/import/__tests__/plan-import.spec.ts` and `import.integration-test.ts` (CSV import with presets, dry run, idempotent apply); ERP CSV export in `order-export.spec.ts`; other-CRM imports planned | partial (B1, B6) |

## §6 Channel implementation

| ID | Requirement | Build | Test | Status |
|---|---|---|---|---|
| R-6.1-1 | Reference connectors per channel table; capabilities published in release registry | B2–B5 | `docs/cta/release-registry.md` (registry, no test) | planned |
| R-6.2-1 | Gmail: scopes, watch, history, backfill, renewal, 404 rebuild, header preservation, threading | B2 (Farmicine later) | upstream Gmail sync | upstream |
| R-6.2-2 | Outlook/Graph: immutable IDs, delta per folder, subscriptions, clientState, renewal, throttling, send semantics | B2 (Farmicine later) | upstream Microsoft sync | upstream |
| R-6.2-3 | Mailbox UX: folders/labels, shared modes, private by default, attach to records, MIME parsing, HTML sanitizing, remote resources off, attachment scanning | B2 | `src/connectors/imap/__tests__/imap-mail.adapter.spec.ts` (MIME parsing, HTML to text, tracker URLs dropped, attachment metadata only); attachment scanning planned | partial (B2) |
| R-6.3-1 | Generic IMAP/SMTP: TLS, selected folders, UIDVALIDITY + UID, IDLE/polling, rebuild on reset, SMTP auth, acceptance vs delivery | B2 (Zoho Mail via IMAP, read-only for mail@) | `src/connectors/imap/__tests__/imap-sync.integration-test.ts`, `src/connectors/imap/__tests__/imap-mail.adapter.spec.ts` (TLS, read-only EXAMINE); `src/outbound/email/__tests__/email-providers.spec.ts` (SMTP submission, STARTTLS required outside tests, acceptance only) | tested (B2) |
| R-6.3-2 | SES (CTA: ZeptoMail first): verified domains, event publishing, bounce/complaint, suppression, SPF/DKIM/DMARC, separate streams | B2 | `src/outbound/email/__tests__/email-providers.spec.ts` (SES v2 SendEmail with configuration set; ZeptoMail), `src/connectors/ses-events/__tests__/ses-events.adapter.spec.ts` (SNS signature, topic binding, bounce/complaint), `src/outbound/email/__tests__/delivery-feedback.integration-test.ts`; SPF/DKIM/DMARC are DNS work for Anish | partial (B2: local fakes) |
| R-6.3-3 | Footers, List-Unsubscribe + RFC 8058 one-click POST with signed token; GET read-only; idempotent suppression; scanner-safe analytics | B2 | `src/outbound/email/__tests__/email-dispatch.integration-test.ts` (List-Unsubscribe + List-Unsubscribe-Post, encrypted token, idempotent POST, read-only GET, forged token refused) | tested (B2) |
| R-6.4-1 | SMS sender provisioning, Twilio/Exotel callbacks with signature checks, actionable errors | B4 | `src/connectors/twilio-messaging/__tests__/twilio-messaging.adapter.spec.ts` (signature verified against Twilio's documented example), `src/connectors/exotel-sms/__tests__/exotel-sms.adapter.spec.ts` | partial (B4: inbound) |
| R-6.4-2 | Inbound, media, templates, Unicode, segments, scheduling, throttling, reconciliation; STOP/HELP rules across providers | B4 | Twilio and Exotel adapter specs (inbound, statuses, STOP/START, DND); sends planned | partial (B4) |
| R-6.4-3 | 10DLC vs toll-free vs short code; India DLT fields and template matching | B4 | `src/outbound/messaging/__tests__/message-dispatch.integration-test.ts` and `messaging-senders.spec.ts` (DLT template ID required for SMS to +91, sent with the Exotel entity ID); 10DLC and short codes not relevant to CTA | partial (C6) |
| R-6.5-1 | Meta Cloud API onboarding, account model (WAAC/PMA), verification, raw-byte signature, subscriptions | B4 | `src/connectors/meta-whatsapp/__tests__/meta-whatsapp-ingress.integration-test.ts` (challenge, raw-byte signature) | partial (B4) |
| R-6.5-2 | BSUID contacts with nullable phone; provider identity mapping | B4 | planned | planned |
| R-6.5-3 | Text/media/interactive; templates; 24-hour window tracking; consent; opt-out; handoff | B4 | `src/connectors/meta-whatsapp/__tests__/meta-whatsapp.adapter.spec.ts` (service window recorded, STOP consent); sends and templates planned | partial (B4) |
| R-6.5-4 | Coexistence, calling, groups only through capability-specific onboarding | B4 | planned | planned |
| R-6.6-1 | PSTN in/out, numbers, SIP/BYOC, caller ID, queues, IVR, transfers, conference, voicemail, DTMF; short-lived WebRTC tokens; pre-dial checks | B4 | planned | planned |
| R-6.6-2 | Call and CallLeg model; recording policy, consent, redaction, restricted playback | B4 | planned | planned |
| R-6.6-3 | Twilio Voice and Exotel first; human-operated calling initially | B4 | planned | planned |
| R-6.7-1 | Telegram standard bot: secret_token, update_id dedupe, retry_after, linking tokens | B5 | `src/connectors/telegram/__tests__/telegram-bot.adapter.spec.ts` | tested (B5, fixtures) |
| R-6.7-2 | Telegram business bot: connection rights, can_reply window, 24-hour gap display, no LLM routing without policy | B5 | `src/connectors/telegram/__tests__/telegram-bot.adapter.spec.ts` (connection rights, can_reply window, aiAllowed false); 24-hour gap display planned | partial (B5) |
| R-6.8-1 | WeChat Official Account: secure-mode signature, safe XML, MsgId dedupe, scoped OpenID/UnionID | B5 | `src/connectors/wechat/__tests__/wechat.adapters.spec.ts`, `src/connectors/wechat/__tests__/wechat-ingress.integration-test.ts`; UnionID binding planned | partial (B5, fixtures) |
| R-6.8-2 | WeChat Customer Service via WeCom: sync_msg cursor after commit, send_msg, assignment | B5 | `src/connectors/wechat/__tests__/wechat.adapters.spec.ts` (callback → sync request, kf/sync_msg page, errcode surfaced); cursor persistence, send_msg and assignment planned | partial (B5, fixtures) |
| R-6.8-3 | WeCom Customer Contact: external contacts, callbacks, employee confirmation tasks | B5 | planned | planned |
| R-6.9-1 | Calendar sync tokens, 410 rebuild, watch renewal, recurrence mapping, People sync, Graph delta, DST tests | B2 | upstream | upstream |

## §7 Communications policy and operations

| ID | Requirement | Build | Test | Status |
|---|---|---|---|---|
| R-7-1 | Consent and preferences by tenant, entity/brand, channel, contact point, purpose, topic, source, evidence, status, time; preference centre; global and brand suppression | B2 | `src/domain/consent/__tests__/consent-ledger.integration-test.ts`, `src/domain/consent/__tests__/contact-point-key.spec.ts`, `src/outbound/email/__tests__/email-dispatch.integration-test.ts` (preference centre, global suppression) | partial (B2: no brand/topic split yet) |
| R-7-2 | Eligibility at enrollment, send, call, replay, failover → allow/deny/needs_review with reason, policy version, action, timestamp; stricter rules win | B2 | `src/domain/consent/__tests__/consent-ledger.integration-test.ts` (allow/deny with reason, policy version, timestamp; stricter wins) | partial (B4) |
| R-7-3 | CTA cap: 20 external emails/day from info@, ListClean-verified addresses only, no guessed addresses (INSTRUCTIONS §5) | B2 | planned: `src/domain/policy/__tests__/cta-send-caps.spec.ts` | planned |
| R-7-4 | Operator dashboard; pause by tenant/channel/sender/campaign; approvals bound to exact scope; failover only to authorized sender; spend reconciliation | B2, B6 | planned | planned |
| R-7-5 | Regional launch packs (India TRAI/DPDP first) | B7 | doc: `docs/cta/deploy/launch-pack-india.md` (planned) | planned |

## §8 LLM management and AI features

| ID | Requirement | Build | Test | Status |
|---|---|---|---|---|
| R-8.1-1 | Record and conversation summaries with citations and uncertainty (CTA: one-paragraph Company summary) | B3 | `src/ai/__tests__/summarize-companies.integration-test.ts` (cited records only, excluded party skipped, AI off writes nothing, opt-in live Twenty run) | partial (B3) |
| R-8.1-2 | Reply and call preparation as editable drafts (CTA: quote drafting saved as Draft only) | B3 | `packages/twenty-apps/internal/cta-crm/src/domain/__tests__/draft-quotation.spec.ts`, `packages/twenty-apps/internal/cta-crm/src/__tests__/crm-commands.integration-test.ts` (quotation drafted as DRAFT only, deterministic pricing with recorded basis) | partial (B3) |
| R-8.1-3 | Extraction and triage as suggestions with evidence and confidence (CTA: enquiry classification ENQUIRY/CM_ENQUIRY/QTY_UNSTATED/PORTAL_BROADCAST/NOISE/ESCALATE, kg normalisation, dedup) | B2, B3 | `packages/twenty-apps/internal/cta-crm/src/domain/__tests__/quantity.spec.ts`, `packages/twenty-apps/internal/cta-crm/src/domain/__tests__/enquiry-classifier.spec.ts`, `packages/twenty-apps/internal/cta-crm/src/domain/__tests__/ingest-email-enquiry.spec.ts`, `packages/twenty-apps/internal/cta-crm/src/__tests__/ingest.integration-test.ts`; LLM parser in B3 | partial (B2) |
| R-8.1-4 | Call notes and coaching from authorized recordings | B4+ | planned | planned |
| R-8.1-5 | CRM and knowledge Q&A with caller permissions and citations (CTA: via MCP read access) | B6 | `docs/cta/guides/read-only-agent-access.md`, `packages/twenty-apps/internal/cta-crm/scripts/setup-read-only-agent.ts` (read-only MCP access, writes proven refused) | partial (B6) |
| R-8.1-6 | Workflow authoring as typed draft | B6 | planned | planned |
| R-8.1-7 | Customer-facing assistant, opt-in per channel and region | — | out-of-scope for CTA phase 1 (INSTRUCTIONS §6 lists no customer-facing assistant) | out-of-scope |
| R-8.1-8 | Rules for computed results; AI sidebar; admin disable by scope; AI outage leaves manual CRM working | B3 | `src/ai/__tests__/ai-gateway.integration-test.ts` (global and task kill switches; events still delivered when AI is off) | partial (B3) |
| R-8.1-9 | Escalation: legal/regulatory and SA Rawther Spices P Ltd items flagged to anish@centraltradeagency.co.in, never auto-replied (INSTRUCTIONS §6) | B2, B3 | `packages/twenty-apps/internal/cta-crm/src/domain/__tests__/enquiry-classifier.spec.ts`, `packages/twenty-apps/internal/cta-crm/src/domain/__tests__/ingest-email-enquiry.spec.ts` (escalation marker only, no reply) | partial (B2) |
| R-8.2-1 | Anthropic Messages reference adapter (OpenAI Responses and cloud/private adapters as follow-ons) preserving tools, streaming, refusal, usage | B3 | `src/ai/__tests__/anthropic-messages.provider.spec.ts` | partial (B3: text, usage, refusal; streaming and tools planned) |
| R-8.2-2 | Provider/deployment catalog with credential reference, region, retention, features, pricing date, health; masked config | B3 | `src/ai/__tests__/ai-gateway.integration-test.ts` (operator price catalogue, model without price refused) | partial (B3) |
| R-8.2-3 | Versioned routing, prompts, schemas, tool allowlists; AiRun stores version tuple, deployment, request ID, latency, tokens, cost, outcome; no content in telemetry | B3 | `src/ai/__tests__/ai-gateway.integration-test.ts` (ledger: model, prompt version, tokens, cost, attempts, request ID; no content) | partial (B3) |
| R-8.2-4 | Routing by entitlement/task/classification/region; atomic budget reservation and reconciliation; quotas, circuit breakers, kill switches; fallback only on transient failure; refusals terminal | B3 | `src/ai/__tests__/ai-gateway.integration-test.ts` (atomic budget reservation, transient-only fallback, refusals terminal) | partial (B3) |
| R-8.2-5 | Model change/price catalog refresh as admin operation | B3 | planned | planned |
| R-8.3-1 | RAG with tenant/record/field/purpose filters before the model; provenance per chunk; citation re-check; per-tenant indexes | B3 | planned: `src/ai/__tests__/retrieval-isolation.spec.ts` | planned |
| R-8.3-2 | All external input treated as content; allowlisted typed tool broker; no SQL or raw credentials in tools | B3 | `src/ai/tasks/enquiry-parse.task.ts` (email as untrusted data); tool broker planned | partial (B3) |
| R-8.3-3 | Human approval bound to argument hash, revision, expiry; recheck on execution; edited/expired proposals need fresh approval | B3 | planned: `src/ai/__tests__/approvals.spec.ts` | planned |
| R-8.3-4 | Provider provenance rules: Telegram out of AI by default; WeChat/WhatsApp equivalents | B3, B5 | planned | planned |
| R-8.3-5 | Google Workspace Limited Use provenance | B3 | planned (only when Google-origin data exists) | planned |
| R-8.4-1 | Provider-neutral evaluation suite in CI with thresholds (0 unauthorized actions, ≥99% valid structured output, ≥95% supported claims); failing model stays disabled | B3 | planned: `src/ai/evals/` + CI job | planned |

## §9 Security, privacy and deployment controls

| ID | Requirement | Build | Test | Status |
|---|---|---|---|---|
| R-9-1 | OIDC, MFA IdP, SAML/SCIM where licensed, revocable sessions, support access flow | — | upstream (no enterprise files copied, ADR 0001) | upstream |
| R-9-2 | Tenant/entity boundaries, ownership, team/territory sharing, field visibility, explicit grants for export/playback/private mail/consent/connector changes | B1, B6 | planned | planned |
| R-9-3 | Same authorization across API, import, search, reports, exports, media, notifications, sockets, AI | B1, B3 | planned | planned |
| R-9-4 | Secrets as brokered references; envelope encryption; log redaction; sanitize inputs; quarantine media; size and decompression limits | B0 (credential references, log redaction, webhook size limit), B2 | `src/platform/logging/__tests__/logger.spec.ts`, `src/platform/credentials/__tests__/credential-reference.spec.ts`, `src/ingress/__tests__/duplicate-webhook.integration-test.ts` (size limit), `src/platform/crypto/__tests__/payload-cipher.spec.ts`, `src/outbound/email/__tests__/delivery-feedback.integration-test.ts` (receipt payloads AES-256-GCM with key rotation, row-bound) | partial (B2) |
| R-9-5 | Legal holds, retention, access/correction, deletion/export jobs, journaled erasure, signed expiring links, offboarding | B7 | planned | planned |
| R-9-6 | Mailbox and workspace privacy, permission reconciliation, separate observability views, threat model, SBOM, dependency and secret checks, incident runbook | B0 (secret scan in CI), B7 | `.github/workflows/ci-cta.yaml` (secret scan step) | partial (B0) |

## §10 Reporting, migration and adoption

| ID | Requirement | Build | Test | Status |
|---|---|---|---|---|
| R-10-1 | Reports listed in §10 with metric definition, zone, currency, basis, refresh, drill-down; win rate and weighted pipeline formulas; snapshots; permissioned exports | B6, C5, C15 | `packages/twenty-apps/internal/cta-crm/src/domain/__tests__/pipeline-forecast.spec.ts` (win rate by count and value, weighted pipeline, forecast by category, quota attainment, each against hand-worked figures with no closed deals, mixed currencies, undated deals and overrides; formula printed next to each figure; month in India time), `weekly-report.spec.ts` (funnel, quote win/loss, pipeline in INR with the rates named); drill-down, snapshots and permissioned exports planned | partial (C15) |
| R-10-2 | Migration: mapping presets, CSV/XLSX, preview, duplicates, batches, reconcile counts; blank vs omitted vs cleared; original IDs; bounded rollback; opt-outs preserved; outbound disabled on imported records | B1 | `packages/twenty-apps/internal/cta-crm/src/import/__tests__/plan-import.spec.ts`, `packages/twenty-apps/internal/cta-crm/src/import/__tests__/import.integration-test.ts`; rollback planned | partial (B1) |
| R-10-3 | CTA seed sheets (Extract Price v2, Raw Botanicals, Purchase Price, supplier contacts); never import SA Rawther Spices P Ltd records | B1 | `packages/twenty-apps/internal/cta-crm/src/import/__tests__/plan-import.spec.ts` (excluded rows skipped and not stored), `packages/twenty-apps/internal/cta-crm/src/domain/__tests__/excluded-parties.spec.ts` | tested (B1) |
| R-10-4 | Two synthetic tenants locally; sandbox and pilot tenants; runbooks; deactivation checklist | B0 (two synthetic tenants), B7 | `src/platform/__tests__/tenant-isolation.integration-test.ts` | partial (B0) |

## §11 Administration and production operations

| ID | Requirement | Build | Test | Status |
|---|---|---|---|---|
| R-11-1 | Admin centre; connection test shows scope, callback reachability, entitlements, cursor, health without secrets | B2 | planned | planned |
| R-11-2 | IaC and CI with lint, types, migrations, contract tests, Playwright, secret scanning, smoke tests; expand-and-contract migrations | B0 (CTA CI), B7 | `.github/workflows/ci-cta.yaml` (lint, types, migrations, unit and integration tests, secret scan, image build, compose and Caddyfile validation), `deploy/scripts/smoke-check.sh`; additive migrations only; Playwright planned | partial (B7) |
| R-11-3 | Targets: 99.9%, p95 < 500 ms reads, webhook ack < 1 s, receipt-to-visible p95 < 15 s, RPO 15 min, RTO 4 h; pilot load mix | B7 | B0 asserts the ack path does no provider work (`src/ingress/__tests__/duplicate-webhook.integration-test.ts`); RPO is 4 h with dumps (documented deviation, WAL-G add-on for 15 min); load suite planned | partial (B7) |
| R-11-4 | Monitoring of ingestion, queues, renewals, gaps, failures, spend, backups; alerts on dead letters and unknown acceptance | B0 (structured operator logs), B7 | `src/platform/logging/__tests__/logger.spec.ts` | partial (B0) |

## §12 Milestones, registry and API surface

| ID | Requirement | Build | Test | Status |
|---|---|---|---|---|
| R-12-1 | Milestone 0 exit: fresh install and readiness pass; two tenants isolated; synthetic webhook → one event after duplicate | B0 | `scripts/check-local-stack.sh`, `src/ingress/__tests__/readiness.integration-test.ts`, `src/platform/__tests__/tenant-isolation.integration-test.ts`, `src/ingress/__tests__/duplicate-webhook.integration-test.ts` | partial (B0: CTA tables and ingress; Twenty UI/media/search isolation is upstream) |
| R-12.1-1 | Release registry, one row per vendor/account/market/capability with status, owner, reason, next evidence; secrets by reference | B0 | doc: `docs/cta/release-registry.md` | tested (doc) |
| R-12.2-1 | Minimum API surface (`/api/v1` CRM, communications, integrations, automation and AI) | B1–B6 | planned per milestone | planned |
| R-12.2-2 | Event envelope: type, source, ID, schema version, time, opaque subject, correlation, causation, tenant (CloudEvents); sample event types | B0 | `src/contracts/__tests__/event-envelope.spec.ts` | tested (B0) |
| R-12.2-3 | RFC 9457 errors with stable codes and correlation reference | B0 | `src/platform/http/__tests__/problem-details.spec.ts` | tested (B0) |

## §14 Assignment deliverables

| ID | Requirement | Build | Test | Status |
|---|---|---|---|---|
| R-14-1 | README with setup, seed, run, test, deploy commands | B0 (setup/run/test), B7 (deploy) | doc: `packages/twenty-cta/README.md` | partial (B0) |
| R-14-2 | API/event contracts, connector SDK and setup guides, migration and rollback, security, admin guide, release registry | B0+ | docs per milestone | partial (B0) |
