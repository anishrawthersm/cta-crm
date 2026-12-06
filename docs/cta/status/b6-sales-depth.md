# B6 Sales and service depth — milestone status

Branch `cta/b6-sales-depth`, stacked on `cta/b3-ai-enquiry-parse` (extends the CTA app). Consolidated tracking: `docs/cta/BUILD_STATUS.md` on the `twenty-cta` branches.

## Delivered (large run 4)
- **Supplier quotes from purchase agents** (INSTRUCTIONS M6): `record-supplier-quote` on `POST /s/supplier-quotes`. Idempotent per caller `sourceReference` (now a unique field). Finds or creates the supplier company (party type SUPPLIER, GSTIN upper-cased) and the product. Converts per-MT/quintal/lb prices to per kg and quantities to kg; validates currency and date. Refuses the excluded party with an escalation.
- **Quotation approval with frozen terms** (spec §2.2, AC-02): new statuses `PENDING_APPROVAL` and `APPROVED`. Submitting needs the same complete fields as sending. The approver must differ from the submitter. Approval stores a hash of the commercial terms, and sending from `APPROVED` refuses if the terms changed. WON freezes the accepted terms (`acceptedTerms` + `acceptedTermsHash`). Sending back to draft needs a reason and clears the approval; reopening a revision clears it too. Rules version `quotation-2026-12-07`.

## Tests run
| Check | Result |
|---|---|
| `yarn lint`, `yarn typecheck` | clean |
| `yarn test:unit` | 70 pass |
| `yarn test` on live `twentycrm/twenty-app-dev:latest` | 13 pass, including a supplier quote posted twice over HTTP and stored once, self-approval refused, and terms frozen on win |

## Assumptions
- Direct `DRAFT → SENT` stays allowed because CTA's owner sends his own quotes; approval is for quotes prepared by others. A value threshold that forces approval can be added once Anish sets one.
- Purchase agents call with a Twenty API key. Give that key a role limited to Supplier quotes, Companies and Products (set up in Twenty settings).

## Not yet done in B6
Versioned workflows and sequences, ERP order handoff, renewals, and MCP read access for Claude agents (Twenty's built-in MCP server; needs a read-only API key role and a short setup guide).
