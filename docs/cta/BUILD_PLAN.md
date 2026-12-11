# CTA CRM — continuous build plan

This is the working plan for the build agent. The product requirements are in `docs/cta/spec/CRM_AI_Build_Specification.md` (the "spec"). CTA's own business scope, data model and standing rules are in `docs/cta/INSTRUCTIONS.md`. Stack mapping is `docs/cta/adr/0001-stack-on-twenty-fork.md`. Where the spec and INSTRUCTIONS.md differ on safety, money, email or legal matters, INSTRUCTIONS.md wins.

## How a continuous build runs

1. Read the spec end to end, INSTRUCTIONS.md, this file, the ADRs and root `CLAUDE.md`.
2. Work milestone by milestone in the order below. One branch per milestone (`cta/b<n>-<slug>`), small commits, PR to `main`, never merge.
3. When a milestone's exit evidence is met or it is blocked only on something Anish must do (accounts, credentials, DNS, provider approval), record status in the tables below, open or update the PR, and move straight to the next independent milestone. Do not stop to wait.
4. Update `docs/cta/BUILD_STATUS.md` (create it on the first run) after every milestone: what landed, tests run with results, PR link, spend so far, blockers.
5. Stop and report only when: the budget rule in INSTRUCTIONS.md §8 is reached, every remaining item is blocked on Anish, or a decision would change scope, money, legal exposure or anything in §8 of INSTRUCTIONS.md.

## Milestone order

| Build # | Spec milestone (§12) | CTA milestone (INSTRUCTIONS §7) | First deliverables |
|---|---|---|---|
| B0 | 0 Foundation | M0 | Requirements-to-tests map (`docs/cta/requirements-to-tests.md`, every spec requirement and AC-01..AC-17 → test file or `planned`), ADRs, local Docker stack passes, `packages/twenty-cta` skeleton, outbox + inbound receipt tables, event envelope (CloudEvents fields per §12.2), test channel adapter, CI job for CTA package, two-workspace isolation test, duplicate-webhook test |
| B1 | 1 Core CRM | M1 | CTA objects (Company, Person, Product, Enquiry, Quotation, Supplier Quote, CM Job, Activity) as code + spec Lead/Opportunity/Task semantics, lead conversion once, merge with audit, guarded stage transitions with version check, dry-run CSV import of CTA sheets on a test DB |
| B2 | 2 Email and service | M2 + M4 | Zoho Mail read connector for mail@ (read-only, never mark/move/delete), `ChannelAdapter` contract (spec §5.1), LLM enquiry parser, shared inbox + cases + SLA, IMAP/SMTP generic adapter, SES/ZeptoMail ESP adapter behind `EmailProvider`, suppression and preference centre. Sends disabled by default; tests use fakes and `@example.com` only |
| B3 | 6 Managed AI (pulled forward, CTA scope) | M5 | AI gateway with model registry (`claude-sonnet-5-5` routine, `claude-opus-5-5` drafting), usage ledger (model, tokens, cost), budgets, quote drafting as Draft only, follow-up ranking, record summaries, escalation of legal / SA Rawther items |
| B4 | 3 Messaging and calls | — | Twilio + Exotel SMS/voice and Meta WhatsApp adapters against local fakes; registry rows `planned` until sandboxes exist |
| B5 | 4 Telegram and WeChat | — | Bot API and WeChat/WeCom adapters against fakes |
| B6 | 5 Sales and service depth | M6 | Versioned workflows, sequences, quotes/approval/ERP handoff, MCP read access for Claude agents, Supplier Quote writes from purchase agents |
| B7 | 7 Production rollout | M3 | Deployment plan + Docker Compose / IaC for an Indian region, backups, HTTPS, restore drill script, release registry (spec §12.1). Anish creates accounts and DNS |

B3 is moved ahead of B4–B5 because CTA's value today is enquiry parsing and quoting, and messaging channels need provider accounts that do not exist yet.

## Release registry

Keep `docs/cta/release-registry.md` per spec §12.1 with status `planned` / `local_verified` / `sandbox_verified` / `pilot_verified` / `production_verified` / `blocked`, owner, reason and next evidence. Credentials appear only as references, never values.

## Hard limits for the build (from INSTRUCTIONS.md §8)

No merging, no deploys, no cloud or paid accounts, no secrets in git, no external email or messages from builds or tests, no SA Rawther Spices P Ltd data, no commercial/enterprise Twenty files copied, core edits logged in `core-changes.md`. Live sends, calls, campaigns and AI actions stay disabled by default.
