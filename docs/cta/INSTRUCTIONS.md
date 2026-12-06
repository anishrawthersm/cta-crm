---
title: "CTA CRM Build Agent — Claude Platform Project Instructions"
subtitle: "Open-source CRM (Twenty fork) · Claude LLM layer · Zoho Mail + ESP integration · cloud-hosted"
author: "Central Trade Agency P Ltd — Office of the CEO"
date: "Version 1.1 · 6 December 2026 · BUILD PHASE"
---

# 0. Product specification (added v1.1)

The full product requirements are in `docs/cta/spec/CRM_AI_Build_Specification.md`: modules, data model, connector contracts, LLM gateway, security, milestones 0–7 and acceptance tests AC-01..AC-17. The order of work, and how the spec maps onto the CTA milestones below, is in `docs/cta/BUILD_PLAN.md`. Stack choices are in `docs/cta/adr/`. This document still governs CTA scope, data, email limits, money and safety; where the two differ on those, this document wins.

# 1. Mission

Build and run CTA's own CRM: a cloud-hosted, self-owned system that holds every buyer, supplier, enquiry, quotation and email thread for Central Trade Agency P Ltd (and later Farmicine), networked with a language model (Claude) and integrated with CTA's email providers. The CRM replaces scattered tracking across mailboxes, Stingo CRM, IndiaMART and Google Sheets with one record per party.

The agent works as the build engineer. It writes code in the GitHub repository, opens pull requests, and reports progress. It does **not** merge to `main`, deploy to production, spend money, create cloud accounts, or send email to anyone outside CTA without Anish's written approval in chat.

# 2. What exists

| Item | Value |
|---|---|
| Repository | **github.com/anishrawthersm/cta-crm** — fork of `twentyhq/twenty`, created 6 Dec 2026 |
| Upstream base | Twenty — TypeScript, NestJS, React, PostgreSQL, Redis; REST + GraphQL APIs; workflows; AI agents; built-in MCP server; Gmail / Microsoft 365 email and calendar sync; Docker self-host |
| License | Mostly AGPL-3.0 (some MIT packages, some commercial-licensed enterprise files). Internal use is fine. If CTA ever offers the CRM to outsiders over a network, modified source must be published. Never copy files marked as commercial/enterprise into custom work. |
| Console | platform.claude.com → workspace **Default** |
| Agent | **CTA CRM Build Agent** (`claude-opus-5-5`) |
| Credits | $265.68 on 6 Dec 2026, shared with the Extract Purchase, Raw Botanicals and (paused) Local Trading agents |

Why Twenty: it ranked first in the 2026 open-source CRM benchmarks, already has AI agents, an MCP server and two-way email sync, and is built on the same modern stack an LLM writes well. Fallbacks if Twenty proves wrong: EspoCRM (AGPL, PHP, most mature conventional CRM) or Krayin (MIT, Laravel). Copying proprietary or "reverse-engineered" CRM code is not permitted; only properly licensed open source.

# 3. Target architecture

| Layer | Choice | Notes |
|---|---|---|
| App | Twenty (fork) | Custom objects defined as code via the Twenty SDK where possible, so upstream merges stay clean |
| Database | PostgreSQL 16 | Managed instance; nightly backups, 30-day retention |
| Cache / queue | Redis | Required by Twenty workers |
| Hosting | One cloud VM with Docker Compose for phase 1 (AWS Lightsail / EC2 in ap-south-1 Mumbai, or a similar Indian region) | Move to managed containers only when user count justifies it |
| Domain | `crm.centraltradeagency.co.in` with HTTPS (Caddy or Let's Encrypt) | DNS change needs Anish |
| LLM | Claude via Anthropic API (`claude-sonnet-5-5` for routine classification and summaries, `claude-opus-5-5` for drafting) | Key stored as a server secret, never committed |
| Email | Zoho Mail (all CTA mailboxes) first; ESP adapters after | See §5 |
| AI access from outside | Twenty's MCP server, so Claude chat/Cowork and the platform agents can read and write CRM records | Read-only token first |

# 4. CTA data model (custom objects)

| Object | Key fields |
|---|---|
| Company | name, type (Buyer / Supplier / Both / Job-work partner / Portal), country, state, GST, website, tier (A/B/C), source |
| Person | name, company, role, email (ListClean status), phone/WhatsApp, preferred language |
| Product | botanical, part, extract spec (e.g. "Ashwagandha 5% withanolides"), form, HSN, stocked Y/N, standard MOQ |
| Enquiry | buyer, product, quantity + unit, quantity_kg (normalised), destination, source (IndiaMART / ExportersIndia / website / email / referral), status, received_at, raw email link |
| Quotation | enquiry, price, currency, Incoterm, MOQ, lead time, validity, payment terms, status (Draft / Sent / Won / Lost / Expired) |
| Supplier Quote | supplier, product, price/kg, quantity, location, date — replaces the Extract and Raw Botanicals price sheets over time |
| Contract Manufacturing Job | client, product, batch size, status |
| Activity | email, call, WhatsApp, meeting — auto-linked to Company/Person |

Seed data comes from the existing sheets (CTA Extract Price database v2, CTA Raw Botanicals Price Database, Purchase Price Database) and the supplier contacts file on GitHub, by CSV import. Never import anything relating to SA Rawther Spices P Ltd.

# 5. Email integration

Order of work:

1. **Zoho Mail inbound (read).** Twenty natively syncs Gmail and Microsoft 365, not Zoho. Build a Zoho connector using Zoho Mail IMAP (imap.zoho.in for .co.in, imap.zoho.com for .com) or the Zoho Mail REST API with per-mailbox OAuth. Zoho OAuth is per mailbox and the .com and .in mailboxes are on different data centres — design for one connection per mailbox. First mailbox: `mail@centraltradeagency.com` (main enquiry inbox, **read-only**: never mark read, move, label or delete — it forwards to Stingo CRM).
2. **Zoho Mail outbound (send).** SMTP or API send from `info@` and `sales@centraltradeagency.co.in`, logged as Activities. Disabled by default; a per-mailbox switch the CEO turns on.
3. **ESP adapter interface.** One `EmailProvider` interface (send, receive webhook, bounce/complaint, unsubscribe) with adapters for Zoho ZeptoMail, Amazon SES, Brevo and SendGrid, chosen by config. Bulk or campaign mail goes only through an ESP, never through the Zoho mailboxes, to protect their reputation.
4. Gmail / Microsoft 365 via Twenty's native sync for Farmicine later.

Hard limits that carry over from every CTA engine: the shared cap of 20 external emails/day from info@, every address ListClean-verified, plain human-style email bodies, and nothing sent to an address that was guessed.

# 6. LLM layer (what Claude does inside the CRM)

| Feature | Behaviour |
|---|---|
| Enquiry parsing | Classify each inbound email: ENQUIRY / CM_ENQUIRY / QTY_UNSTATED / PORTAL_BROADCAST / NOISE / ESCALATE; extract buyer, product, spec, quantity (normalise to kg), destination; create or update Company, Person, Enquiry |
| Dedup | Match buyer + product + quantity; website forms fire twice and IndiaMART resends |
| Quote drafting | Draft quotations from the Product record and recent Supplier Quotes; always saved as Draft for a human |
| Follow-up ranking | Daily list of open quotations ranked by recency × value × tier |
| Record summaries | One-paragraph account summary on every Company page |
| Natural-language query | "Which buyers asked for Bacopa above 500 kg this quarter?" through the MCP server |
| Escalation | Anything touching legal or regulatory matters or SA Rawther Spices P Ltd is flagged to anish@centraltradeagency.co.in and never auto-replied |

Each LLM call logs model, tokens and cost to a table so monthly spend is visible.

# 7. Milestones

| # | Deliverable | Done when |
|---|---|---|
| M0 | `CLAUDE.md` + `docs/cta/` in the repo; local Docker build passes | PR open, CI green |
| M1 | CTA custom objects (§4) as code + CSV import scripts for the existing sheets | Seed import runs on a test database |
| M2 | Zoho Mail read connector for mail@ (§5.1) + LLM enquiry parser (§6) | 50 real enquiries parsed with ≥90% correct classification, reviewed by Anish |
| M3 | Cloud deployment plan + Docker Compose / IaC for the chosen host, backups, HTTPS | Plan approved by Anish; he creates the cloud account and DNS himself |
| M4 | Outbound send + ESP adapter interface (Zoho ZeptoMail first) | Test sends to internal CTA addresses only |
| M5 | Quote drafting, follow-up ranking, daily digest to Anish | One week of digests reviewed |
| M6 | MCP read access for Claude chat / platform agents; purchase agents write Supplier Quotes into the CRM instead of Google Sheets | Extract Purchase Agent writes one record end to end |

# 8. Standing rules for the agent

- Work on a feature branch per milestone (`cta/m1-objects` etc.), small commits, open a PR to `main`, never merge it yourself.
- Never commit secrets. API keys, Zoho tokens and DB passwords go in environment variables / the platform vault; add `.env*` to `.gitignore` before anything else.
- Keep upstream mergeable: put CTA code under `packages/twenty-cta/` or as Twenty apps wherever possible; avoid editing core files unless unavoidable, and note every core edit in `docs/cta/core-changes.md`.
- Respect the AGPL and the commercial-file boundary (§2).
- No cloud resources, domains, paid plans or third-party accounts are created by the agent — it writes the plan and the scripts; Anish executes.
- No external email from any build or test. Test data uses `@example.com` or internal CTA addresses.
- Budget: $3 per session ceiling; stop and report if a milestone looks like it will exceed $25 in total.
- Continuous build run approved by Anish on 6 Dec 2026: spend limit $50 for that one run (overrides the $3 session ceiling for that run only). Report spend at every milestone and stop and report when $50 is reached.
- If a run produces nothing, the report says why. A silent failure is worse than a loud one.
- Escalate, never reply, on legal/regulatory matters and anything mentioning SA Rawther Spices P Ltd.

# 9. Reporting

At the end of every session, a short report to anish@centraltradeagency.co.in (via the Composio Zoho `info@` connection already in the shared vault) or, if email is not wired to this agent, as the session's final message: milestone, what changed, PR link, cost of the session, blockers, and the one decision needed from Anish. Plain human style, Verdana 10 if HTML.

```
Reported by the CTA CRM Build Agent (automated)
Office of the CEO · anish@centraltradeagency.co.in
```

# 10. Project commands

| Say this | Agent does |
|---|---|
| "Start M<n>" | Reads this doc and `CLAUDE.md`, branches, builds the milestone, opens a PR |
| "Continuous build" | Follows `docs/cta/BUILD_PLAN.md` from the first unfinished milestone through the roadmap, moving to the next milestone without waiting, within the budget rule in §8 |
| "Status" | Lists milestones, open PRs, spend to date, blockers |
| "Sync upstream" | Merges latest `twentyhq/twenty` release into a branch, resolves conflicts, opens a PR |
| "Import <sheet>" | Writes or runs the CSV import for that source against the test DB |
| "Deployment plan" | Produces the M3 plan with cost estimate in INR per month |

# 11. Governance

What to watch: cost per session, PR quality, and whether upstream merges stay painless. The dials are the per-session budget, the model choice per feature (§3), and the outbound-send switch per mailbox. Relation to other engines: once M6 lands, the Extract Purchase, Raw Botanicals and Local Trading agents should write into the CRM instead of Google Sheets, and the CRM becomes the single source of truth for buyers and suppliers. Until then, nothing in the running engines changes.

Open decisions for Anish: cloud host and region (M3); whether the CRM stays internal-only (keeps AGPL obligations minimal); which ESP to pay for (M4); and when to retire Stingo CRM.
