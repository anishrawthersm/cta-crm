# B6 Sales and service depth — milestone status

Branch `cta/b6-sales-depth`, stacked on `cta/b3-ai-enquiry-parse` (extends the CTA app). Consolidated tracking: `docs/cta/BUILD_STATUS.md` on the `twenty-cta` branches.

## Delivered (large run 4)
- **Supplier quotes from purchase agents** (INSTRUCTIONS M6): `record-supplier-quote` on `POST /s/supplier-quotes`. Idempotent per caller `sourceReference` (now a unique field). Finds or creates the supplier company (party type SUPPLIER, GSTIN upper-cased) and the product. Converts per-MT/quintal/lb prices to per kg and quantities to kg; validates currency and date. Refuses the excluded party with an escalation.
- **Quotation approval with frozen terms** (spec §2.2, AC-02): new statuses `PENDING_APPROVAL` and `APPROVED`. Submitting needs the same complete fields as sending. The approver must differ from the submitter. Approval stores a hash of the commercial terms, and sending from `APPROVED` refuses if the terms changed. WON freezes the accepted terms (`acceptedTerms` + `acceptedTermsHash`). Sending back to draft needs a reason and clears the approval; reopening a revision clears it too. Rules version `quotation-2026-12-07`.

## Delivered (large runs 5 and 6)
- **Approval threshold** (application variable `CTA_QUOTE_APPROVAL_THRESHOLD_INR`, default 0 = every quote needs approval, pending Anish's value; FX rates in `CTA_FX_RATES_TO_INR`). A direct Draft → Sent is allowed only below the threshold; a currency without a rate always needs approval; missing or invalid settings count as 0. Settings come from the workspace, never from the caller. Rules version `quotation-2026-12-08`.
- **Read-only agent access** over Twenty's MCP server: `yarn setup:read-only-agent` creates the "AI agent (read-only)" role and a key, and releases the key only after proving every advertised write is refused. Guide: `docs/cta/guides/read-only-agent-access.md`, including the tool-list gap on four system objects (advertised, but refused when called).
- **ERP order handoff:** new Order request object. A won quotation creates one PENDING order request per accepted revision (unique `quotation:<id>:rev:<n>`), with a payload built from the frozen accepted terms (schema `order-request-v1`: stable quote and line IDs, buyer, quantities, prices, terms). Retries via `POST /s/orders/request` return the same request. The ERP adapter (Tally or other) that moves requests to ACCEPTED/REJECTED waits on Anish's choice of system.

## Tests run
| Check | Result |
|---|---|
| `yarn lint`, `yarn typecheck` | clean |
| `yarn test:unit` | 77 pass |
| `yarn test` on live `twentycrm/twenty-app-dev:latest` | 14 pass, including: threshold 0 blocks direct send and a raised threshold allows it; supplier quote stored once; self-approval refused; win freezes terms and creates exactly one order request |
| `yarn setup:read-only-agent` against the same server | key released only after 4 advertised-but-refused objects were probed; all test keys revoked afterwards |

## Assumptions
- Until Anish sets a threshold, every quote needs approval, and an approver must be a different person from the submitter. With one active user, quotes can only be sent after a second user approves, or once a threshold is set.
- Purchase agents call with a Twenty API key. Give that key a role limited to Supplier quotes, Companies and Products (set up in Twenty settings).

## Not yet done in B6
ERP adapter (Tally or other, Anish's choice), versioned workflows and sequences (sequences need a send path), renewals.
