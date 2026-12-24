# Vendor management build plan

Source: the owner's request of 24 December 2026, his build guide (30 pages) and its backlog of 144 requirements. IDs such as SUP-03 are the backlog's. `coverage.md` shows, for each ID, what is built and the test that proves it.

## Main choices

1. **Inside the CRM app, not a separate service.** The guide sketches a Python API with its own database. He asked for full integration, and the CRM already has vendors, products, supplier quotes, users and permissions. So the guide's rules are built in TypeScript in the CTA app. Nothing has to be synchronised, and there is one login. See ADR 0010.
2. **A vendor is never approved as a whole.** An approval covers one vendor, one product, one buying entity, one delivery site and one period (SUP-03).
3. **A stored state is not enough.** Every order checks identity, evidence dates, open issues, holds and the policy again at that moment (EVD-04, BUY-01).
4. **A second person decides.** The person who asks can never approve. With no approvers set, nothing can be approved (ORG-04).
5. **It sends and pays nothing.** The system prepares wording for price requests and records that a person sent it. It never emails a vendor or moves money.

## Slices

| Slice | What it adds | Pull request |
|---|---|---|
| V1 | Comparison, plan, ADR 0010, records, vendor file, documents, policy, approvals, exit | #39 |
| V2 | Price requests, landed cost, awards, orders, goods received, specifications, lots, issues, trace | #40 |
| V3 | Bills, bank detail changes, agreements, scorecards | #41 |
| V4 | Vendor desk, record steps, lists, menu, commands, digest, daily check, health check, import, demo data, guide, coverage | the last one |

## Not planned, and why

- **External workforce (WRK) and site work (SIT):** no agency labour, permits or dispatch in scope.
- **Vendor portal (INT-03, INT-04, INT-07, INT-08):** outside logins need a security review and hosting decisions first. Staff enter quotes and documents.
- **Assisted workflows (AID):** the rules have to be trusted first. The CRM's AI gateway can add document reading later.
- **Bank data, payments, e-invoicing, e-signature:** they stay in the accounting and banking systems. The CRM keeps a masked reference only.

## How each slice is proved

Unit tests named after the backlog ID, the app applied to a real Twenty server, and an integration test for each main path. Sample data is made up.
