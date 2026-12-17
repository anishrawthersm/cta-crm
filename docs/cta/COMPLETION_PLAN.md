# CTA CRM: completion plan (continuous run from 11 December 2026)

This plan picks up where the 6–7 December build stopped. It replaces scheduled runs with one long continuous run, done slice by slice in a single session. `BUILD_PLAN.md`, `INSTRUCTIONS.md` and the root `CLAUDE.md` still govern; where they differ on safety, money, email or legal matters, `INSTRUCTIONS.md` wins.

## Where the build stood on 11 December 2026

- Code lives on GitHub in `anishrawthersm/cta-crm` (fork of `twentyhq/twenty`). `main` holds only the CTA `CLAUDE.md` and `docs/cta/INSTRUCTIONS.md`.
- B0–B9 are built on 15 stacked branches with 16 draft PRs (#1–#16), none merged. `cta/b9-local-dashboard` (PR #16) contains every earlier branch, so it is the whole CRM as built.
- CTA CI (engine lint, typecheck, unit + integration on Postgres 16 and GreenMail, app lint/typecheck/unit, production config, secret scan) is green on #14–#16.
- Baseline re-run on 11 December: app 117 unit tests pass; engine 157 pass and 1 skipped after one fix (a test clock pinned to 7 December had expired, see C1).
- Waiting on Anish (unchanged since 7 December): Zoho IMAP app password for mail@ (blocker 5), Anthropic key and budget (6), messaging sandboxes (7), ERP target (8), host and DNS (9), Docker Desktop on the laptop (10), CSV exports of the CTA sheets (4).

## What "complete" means

The CRM is complete when every CTA milestone in `INSTRUCTIONS.md` §7 (M0–M6) is built and verified locally or in CI, the CTA-relevant parts of the spec that need no outside account are built, and every remaining item is either a step only Anish can take or recorded as out of scope with a reason. Exit gates that need real data or live accounts (50 real enquiries reviewed, a week of digests, a test send, the deployed host) stay with Anish, and this run builds the tooling that makes each of those a short job for him.

## Slices, in order

Each slice is one branch `cta/b<n>-<slug>` stacked on the one before, one draft PR, tests passing, and a line in `BUILD_STATUS.md`.

| # | Branch | Slice | Why it matters to CTA | Done when |
|---|---|---|---|---|
| C1 | `cta/b10-completion-plan` | This plan; fix the expired test clock in the dispatch test; bring `requirements-to-tests.md` up to date with what B2–B9 actually built | The tracking files were last refreshed at B0 and now under-report the build | Engine and app suites green; map reflects the code |
| C2 | `cta/b11-enquiry-review-kit` | Export parsed enquiries to a review CSV, read Anish's verdicts back, score accuracy and escalation misses | Turns the M2 exit gate (50 real enquiries, ≥ 90 %) into a one-sitting review | Round-trip tested on synthetic data |
| C3 | `cta/b12-digest-email` | Email the daily digest to an internal CTA address through the engine's send gate (off by default, internal recipients only) | M5 asks for a daily digest to Anish; today it is only a note | Queued once per day, idempotent, refused for non-CTA recipients |
| C4 | `cta/b13-lead-routing` | Explainable assignment of new enquiries to sales owners (rules by product, country, tier; round robin and workload; manual override kept) | Enquiries reach Gagana, Prithvin or Shaziya without hand sorting | Every assignment stores its reason |
| C5 | `cta/b14-manager-reports` | Weekly manager report: enquiry funnel by source, quotations won/lost with reasons, open pipeline by stage at dated FX | Spec R-1-1 manager view and AC-16 snapshots | Report note built from records, figures tested |
| C6 | `cta/b15-messaging-send` | WhatsApp template and SMS (Twilio, Exotel with India DLT template IDs) send adapters behind the same gates as email: switches off, consent, quiet hours, test-recipient allowlist | Lets CTA turn on WhatsApp the day a sandbox exists | Fakes only; nothing can send while switches are off |
| C7 | `cta/b16-signed-webhooks` | Signed outbound webhooks (event ID, timestamp, HMAC, schema version, secret rotation, capped retries) for purchase agents and the ERP | Lets other CTA engines react to CRM events without polling | Signature verified by a reference receiver in tests |
| C8 | `cta/b17-erasure-key-rotation` | Erasure request across CTA tables (receipts, consent kept as minimal proof, delivery attempts, AI ledger text) and receipt key rotation | Spec R-3-9 and AC-17; needed before real customer data | Erasure replayable after restore; old keys still decrypt during rotation |

After C8 the run refreshes `BUILD_STATUS.md`, the release registry and this file, and reports.

## Out of scope for this run (with reason)

- **Voice calling (Twilio Voice, Exotel), knowledge base and customer portal**: no CTA use today and each needs provider accounts; spec rows stay `planned`.
- **Gmail and Microsoft 365 mail and calendar**: Twenty syncs these natively; CTA wrappers come with Farmicine.
- **Live WeChat / WeCom**: needs a China entity and a PIPL review.
- **Upstream Twenty sync**: the fork is five days old; sync once the stack is merged, as its own PR.
- **Anything needing an account, key, host, DNS or money**: listed in `BUILD_STATUS.md` blockers for Anish.

## Rules for the run

Same as `BUILD_PLAN.md`: no merging, no deploys, no accounts, no secrets in git, no external email or messages from builds or tests, no SA Rawther Spices P Ltd data, no commercial Twenty files, core edits logged in `core-changes.md`, live switches off by default, commit messages without AI attribution.

## Where it stands at the end of the run (11 December 2026)

All eight slices are built, each on its own draft PR stacked on the one before: C1 #17, C2 #18, C3 #19, C4 #20, C5 #21, C6 #22, C7 #23, C8 #24. `cta/b17-erasure-key-rotation` (#24) holds the whole CRM. Every code item that needs no outside account is done; what remains is Anish's.

| CTA milestone | Code | What is left, and whose |
|---|---|---|
| M0 Foundation | done, CI green | — |
| M1 Objects and import | done | Anish: CSV exports of the four price sheets for the first real import (blocker 4) |
| M2 Mail connector and parser | done, plus the review kit (C2) | Anish: Zoho IMAP app password or a folder of `.eml` exports, then one review sitting for the 50-enquiry gate |
| M3 Deployment | plan, Compose, HTTPS, backups, restore drill, erasure replay | Anish: approve the plan, create the host, DNS and backup bucket (blocker 9) |
| M4 Outbound send | email (C2 of B2), WhatsApp and SMS (C6), all off by default | Anish: sender credentials, then one internal test send per channel |
| M5 Drafting, ranking, digest | done, digest by email (C3), weekly report (C5) | Runs once deployed; set the digest recipients and sender |
| M6 Agent access | read-only MCP, supplier-quote writes, signed webhooks (C7) | One purchase-agent write end to end on the deployed CRM |

Decisions only Anish can make: whether to merge the stacked PRs into `main` (#1 to #24, in order), the host and region, the ERP that should receive orders (blocker 8), which messaging channel to open first (blocker 7), and the sales owners and rules for enquiry routing.

## Next phase (from 11 December 2026, evening)

Anish merged #1 to #24 into `main` on 11 December and set three things for the next build:

- **WhatsApp and SMS are not needed.** The C6 adapters stay in the code with every switch off; they are out of the go-live list and need no accounts.
- **Zoho Mail is connected to Claude.** The first real-mail sample for the M2 gate was read through that connection, read-only: 50 recent, already-read messages from mail@, with unread mail, bank, job-site and internal mail left alone. The sample and the review sheet stay on CTA's side and are never committed. The deployed CRM still needs its own read access to mail@ (IMAP app password or Zoho OAuth), because Claude's connection is not something the server can use.
- **C9 `cta/b18-real-mail-tuning`:** the first pass over real mail showed three kinds of mistake the synthetic tests never had: sellers pitching CTA read as buyers, vendor bills and repair quotes read as enquiries, and lab or portal notices about CTA's own samples and purchases read as enquiries (a sample weight became a quantity). The classifier now treats these as noise unless the mail also asks CTA for a price or quote. Tests use made-up wording only.

- **C10 and C11 (12 December):** #26 fixed the app install (select values Twenty rejects, and a WhatsApp field name that clashes on Twenty's dev seed) and #25 was merged with it. C11 `cta/b20-fork-ci-guard` stops Twenty's own deploy, translation, catalogue-sync and dispatch jobs from running in CTA's copy, where they fail for want of Twenty's accounts, and lets jobs that asked for Twenty's larger paid runners use standard ones here, so `main` stops showing red and stuck runs.

What is left for go-live: Anish's one review sitting on the 50-mail sheet, then host and DNS, the Anthropic key, and mail@ access for the server.

## Phase 2: the rest of the spec (from 17 December 2026)

On 17 December Anish asked for the runs needed to build the whole CRM. The CTA milestones M0 to M6 are built; what remains in `requirements-to-tests.md` is 48 rows marked `planned` and 75 `partial`. This phase builds every row that matters to CTA's bulk-extract trade and needs no outside account, and records a reason for each row it leaves.

Same rules as phase 1 (above, and `INSTRUCTIONS.md`): one branch and one draft PR per slice, stacked on the one before; tests with made-up data only; every live switch off by default; no sends, accounts or secrets; no merging without Anish's word.

| # | Branch | Slice | Spec rows | Done when |
|---|---|---|---|---|
| C13 | `cta/b22-phase-2-plan` | This plan | — | Plan on its own PR |
| C14 | `cta/b23-web-lead-capture` | Enquiries from the CTA website form and a public API: source, attribution, consent and owner captured; spam guard and rate limit; the same classifier and duplicate check as mail | R-2.2-1 | A form post and an API post each become one enquiry; spam and repeats refused with a reason |
| C15 | `cta/b24-pipeline-forecast` | Forecast category, monthly quota per owner, close reasons required on win or loss, stage gates; win rate and weighted pipeline with stated formulas in the weekly report | R-2.2-6, R-10-1 | Figures tested against hand-worked examples |
| C16 | `cta/b25-account-hierarchy` | Parent and child companies (group buyers), buying roles on deals, account health with its definition and how fresh it is, tags and segments | R-2.2-4 | Roll-up and health tested; no loops in the hierarchy |
| C17 | `cta/b26-campaigns` | Lists and saved segments, versioned email templates with test recipients and a preview using the real rules, scheduled sends through the existing gate, unsubscribe, delivery tracking without pixels, and the INSTRUCTIONS §5 cap: 20 external emails a day from info@, verified addresses only | R-2.3-1, R-2.3-2, R-2.3-3, R-2.3-7, R-7-3 | Cap and verification refuse with a reason; nothing sends while switches are off |
| C18 | `cta/b27-product-documents` | Versioned product documents (COA, MSDS, spec sheet, certificates) with review, audience and expiry, linked to quotations and service cases; expiring documents in the daily digest | R-2.4-4 (CTA form: document library, no portal) | Expired or unreviewed documents can't be attached to a quotation |
| C19 | `cta/b28-agent-api-hardening` | Version checks on engine writes, scoped service keys for agents, an audit endpoint, and approvals bound to the exact arguments (a changed or expired proposal needs a fresh yes) | R-4-10, R-8.3-3 | Stale writes and widened approvals refused in tests |
| C20 | `cta/b29-operator-controls` | Pause by channel, sender or campaign; settings published as immutable versions with a change preview | R-7-4, R-2.1-5 | Pause stops queued sends with a reason; every setting change is versioned |
| C21 | `cta/b30-phase-2-close` | Refresh the requirements map, build status and release registry; record a reason for every row still `planned` | — | No row is `planned` without a reason |

Left out of phase 2, with reasons: voice calling and call recording (R-6.6, R-8.1-4: no CTA use, needs Twilio Voice or Exotel accounts); WeChat and WeCom live use (needs a China entity and a PIPL review); Gmail, Microsoft 365 and calendar wrappers (Twenty syncs these; CTA uses Zoho); a customer portal and self-service forms (no CTA use); a visual workflow editor (Twenty ships one upstream); retrieval with embeddings and a provider-neutral eval suite in CI (needs the Anthropic key first); regional launch packs beyond India.


## Where it stands at the end of phase 2 (17 December 2026)

Every phase 2 slice is built, each on its own draft PR stacked on the one before, from #29 (C13) to #37 (C21); `cta/b30-phase-2-close` (#37) holds the whole CRM. Nothing is merged, deployed or switched on.

| Slice | PR | What was built |
|---|---|---|
| C13 | #29 | This phase 2 plan |
| C14 | #30 | Enquiries from the CTA website form and a partner API: spam, origin, size and rate limits with reasons, duplicates answered once, attribution and consent kept, same classifier and duplicate check as mail; off by default |
| C15 | #31 | Forecast category, monthly quota per owner, close reasons required on win or loss, stage gates; win rate and weighted pipeline with stated formulas in the weekly report |
| C16 | #32 | Parent and child companies (group buyers) with loop checks and roll-ups, buying roles on deals, account health with its definition and freshness, tags |
| C17 | #33 | Contact lists and saved segments, versioned email templates with preview and internal test sends, approved campaigns, unsubscribe, delivery reporting without pixels, and the INSTRUCTIONS §5 rules on every external email (20 a day from info@, ListClean Valid only, never guessed, never from mail@) |
| C18 | #34 | Product document library (COA, MSDS, spec sheets, certificates) with versions, review, audience and expiry; unreviewed or expired documents cannot go on a quotation; expiring documents in the daily digest |
| C19 | #35 | Scoped service keys for agents, version checks on engine writes, an audit trail, and approvals bound to the exact arguments |
| C20 | #36 | Pause and resume by workspace, channel, sender or campaign; operator status; send settings saved as immutable versions with a change preview |
| C21 | #37 | Erasure now covers web-form and API enquiry records (migration 0013) and phones typed with spaces; requirements map, build status and release registry brought up to date; every `planned` row says why |

In `requirements-to-tests.md` at the end of phase 2: 32 rows `tested`, 100 `partial`, 18 `planned` (each with its reason), 9 `upstream`, 1 `out-of-scope`.

What is left, and whose:

| What | Whose |
|---|---|
| Merging the stacked PRs #29 to #37 into `main`, in that order | Anish |
| Turning on the live switches (outbound email, website and partner enquiries, campaigns, AI), one at a time after a test | Anish |
| An ESP sender for campaign mail (ZeptoMail or SES account, domain verification) | Anish |
| ListClean results on contacts before the first external email | Anish |
| Agent keys: which agents get which scopes, made with `yarn agent-keys` on the host | Anish |
| Host and DNS for the CRM (approval of `docs/cta/deploy/DEPLOYMENT_PLAN.md`) | Anish |
| The Anthropic key, model prices and a monthly budget on the worker host | Anish |
| Read access to mail@ for the server (Zoho IMAP app password or Zoho OAuth) | Anish |
| The one review sitting on the 50-mail sheet (the M2 gate) | Anish |

Still `planned` on purpose, with the reason in each row: voice calling and recording, WeChat and WeCom live use, WhatsApp-only features, Gmail and Microsoft 365 sync and Google provenance, Twenty's own workflow editor, retrieval with embeddings, Zoho OAuth, and two-way sync with a second system of record (waits on the ERP decision).
