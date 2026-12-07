# B2 Email and service — shared inbox, cases and SLA (app)

Branch `cta/b2-cases-sla`, stacked on `cta/b6-sales-depth` (extends the CTA app). Consolidated tracking: `docs/cta/BUILD_STATUS.md` on the `twenty-cta` branches.

## Delivered (laptop run, 7 December 2026)
- **Case object** (`serviceCase`): subject, unique case key (source Message-ID), status, priority, category, queue (INTAKE / SALES / SERVICE / ACCOUNTS), assignee, channel, source reference, SLA due dates, first response, resolution, pause, breach, escalation, resolution code, reopen count, version; relations to Company and Person.
- **`open-case`** (`POST /s/cases/open`): one case per source key; known senders route by category, unknown senders go to INTAKE for identity review; quality complaints default to HIGH; the excluded party is escalated and nothing is stored.
- **`transition-case`** (`POST /s/cases/transition`): NEW → OPEN needs an assignee; OPEN ↔ WAITING_ON_CUSTOMER pauses the clock (the published policy allows no other pause) and shifts due dates by the paused business time on resume; RESOLVED needs a resolution code; CLOSED; reopen needs a reason and gets a fresh resolution target. Stage history uses the existing stage-transition audit with rules version `sla-2026-12-07`.
- **Business-hours clock**: IST, Monday–Saturday 09:30–18:30 (assumption until Anish confirms office hours), holidays from the `CTA_SERVICE_HOLIDAYS` application variable. IST has no daylight saving, so a fixed offset is exact.
- **SLA targets** (business minutes): Urgent 60 / 480, High 240 / 1080, Normal 540 / 2700, Low 1080 / 5400 (first response / resolution).
- **`check-case-slas`** (every 15 minutes and `POST /s/cases/check-slas`): marks first-response and resolution breaches once, stamps the first escalation time, never clears a breach. A breach is also recorded at resolution, so nothing falls between two sweeps.
- **Shared inbox views**: "Service inbox" (active cases, soonest resolution first), "Case intake" (unknown senders), "SLA breached".

## Tests
| Check | Result |
|---|---|
| `yarn lint`, `yarn typecheck` | clean |
| `yarn test:unit` | 20 files, 87 pass (adds the business-hours clock and the case lifecycle: one case per message, intake routing, pause and resume, resolution code, reopen reason, breach sweep, no breach while waiting) |
| Live-server test (`crm-commands.integration-test.ts`, case from intake to closed) | written; not run on the laptop (needs Docker for `twenty-app-dev`); runs in Twenty's app CI |

## Not done
Case transfer as its own command (edit queue or assignee on the record for now), parent-child cases, customer-visible updates and portal, satisfaction surveys, knowledge articles. Emailing customers from a case goes through the twenty-cta send path (`POST /internal/v1/messages`), which stays switched off until Anish enables a sender.
