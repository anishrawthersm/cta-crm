# CTA CRM (Twenty app)

Central Trade Agency's data model and commands for the Twenty fork. Design: `docs/cta/adr/0003-crm-data-model-as-twenty-app.md`.

## What it adds

| Object | Purpose |
|---|---|
| Product | Botanical, plant part, extract spec, form, HSN, stocked, standard MOQ |
| Enquiry | The spec's Lead: buyer request with status, classification, quantity + unit, quantity in kg, destination, source, received time, original email link |
| Quotation | Offer to a buyer: price per kg, quantity, Incoterm, MOQ, lead time, validity, payment terms, revision; status changes only through `transition-quotation` |
| Supplier quote | Price a supplier quoted CTA; replaces the price sheets |
| Contract manufacturing job | Client, product, batch size, status |
| Activity (`interaction`) | Logged email, call, WhatsApp or meeting |
| Stage transition | Append-only history of guarded status changes, with actor and rules version |
| Merge audit | Who merged which records, with the merged-away identifiers |
| Sequence / Sequence enrollment | Versioned outreach steps (email, task, wait, forward-only branch) and contacts moving through a pinned version |
| Case (`serviceCase`) | Service case in a shared queue with business-hours SLA due dates, pause, breach and escalation |

Standard objects get: Company party type, tier, source, GSTIN; Person ListClean status, verified-at, WhatsApp, preferred language; Opportunity `sourceEnquiryKey` (unique) and `stageVersion`.

## Commands (logic functions, authenticated HTTP routes)

| Function | Route | Does |
|---|---|---|
| `convert-enquiry` | `POST /s/enquiries/convert` | Links or creates the buyer and contact and creates one opportunity; repeat calls return the first outcome |
| `transition-enquiry` | `POST /s/enquiries/transition` | NEW → QUALIFIED/QUOTED/DISQUALIFIED/DUPLICATE, DISQUALIFIED → NEW |
| `transition-quotation` | `POST /s/quotations/transition` | DRAFT → SENT (requires price, quantity, Incoterm, validity, payment terms), SENT → WON/LOST/EXPIRED, revise or reopen to DRAFT |
| `merge-records` | `POST /s/records/merge` | Merges companies or people (dry run available) and writes a merge audit |
| `open-case` | `POST /s/cases/open` | Opens one case per source message; unknown senders go to the INTAKE queue |
| `transition-case` | `POST /s/cases/transition` | Assign, wait on customer (pauses SLA), resolve (needs resolution code), close, reopen (needs reason) |
| `check-case-slas` | every 15 min, `POST /s/cases/check-slas` | Marks SLA breaches once and stamps escalation |
| `manage-sequence` | `POST /s/sequences/manage` | `publish`, `revise`, `enroll` or `stop` |
| `advance-sequences` | hourly, `POST /s/sequences/advance` | Runs due steps after the stop rules (reply, conversion, changed definition) |
| `export-order-requests` | `POST /s/orders/export` | CSV batch of pending order requests (pass `batchId` to download a batch again) |
| `record-erp-decision` | `POST /s/orders/decision` | Records ACCEPTED or REJECTED from the ERP once |
| `create-renewals` | daily, `POST /s/orders/renewals` | One renewal opportunity per accepted order before the reorder cycle ends |

Every command takes `expectedVersion` and refuses with `VERSION_CONFLICT` if the record changed. Anything naming the excluded party returns `ESCALATION_REQUIRED` and changes nothing.

## Talk to the CRM (command layer)

Design: `docs/cta/adr/0009-command-layer.md`; owner guide: `docs/cta/guides/talk-to-your-crm.md`.

- **One entry point:** `crm-command` (`POST /s/command`, body `{ text, attachments?, confirm?, cancel? }`). It is also declared as a tool, so Twenty's AI agent ("CTA Assistant") and MCP clients can use it, and the "Talk to CRM" command-menu item opens a chat panel.
- **Registry** (`src/command/registry/`): 23 commands, each with argument spec, risk (`read` / `write` / `external`), preview and executor that call the existing domain commands. Reads answer at once; writes become a proposal (`Command` record) that runs only after "yes"; external actions say so explicitly.
- **Planning:** the twenty-cta AI gateway task `command-plan-v1` when the app variables `CTA_INTERNAL_API_URL`, `CTA_INTERNAL_API_TOKEN` and `CTA_INTERNAL_WORKSPACE_ID` are set and `CTA_COMMAND_AI_ENABLED` is not `false`; otherwise the deterministic rules in `src/command/rule-planner.ts`, then a menu.
- **Input:** text, pasted email or WhatsApp text, photos and PDFs (read by `document-extract-v1`), CSV sheets (matched to the import presets, one confirmation). Voice returns "not set up" until a transcriber is chosen.
- **Evaluation:** `src/command/evals/owner-commands.v1.json` (61 owner commands, including refusals); the rules planner must pick the right command for ≥ 95% and fill the fields for ≥ 95%.

## CRM health and demo

Ctrl+K → **CRM health and demo** runs read-only self-tests for every function (`crm-health`, `POST /s/health`) and offers a sample command per function. Local demo: `packages/twenty-cta/scripts/start-local.ps1` (guide: `docs/cta/guides/open-and-verify.md`); `yarn seed:demo` loads synthetic data into a localhost Twenty only.

## Develop and test

Requires Node 26 and the Twenty CLI (`npm install -g twenty@2.68.0`).

```bash
yarn install
yarn lint && yarn typecheck && yarn test:unit
# Integration: installs the app into a running Twenty and runs the deployed functions.
docker run -d -p 2021:2021 -e NODE_PORT=2021 -e SERVER_URL=http://localhost:2021 twentycrm/twenty-app-dev:latest
yarn test        # defaults to http://localhost:2021 and the image's seeded dev token
```

## Import the CTA sheets

Export each Google Sheet as CSV, then:

```bash
yarn import:csv --preset extract-price --file extract-price.csv                 # dry run, CSV only
TWENTY_API_URL=... TWENTY_API_KEY=... yarn import:csv --preset extract-price --file extract-price.csv --check-crm   # dry run against the CRM (read-only)
TWENTY_API_URL=... TWENTY_API_KEY=... yarn import:csv --preset extract-price --file extract-price.csv --apply       # write
```

Presets: `supplier-contacts`, `extract-price`, `raw-botanicals-price`, `purchase-price`. Header aliases are in `src/import/import-presets.ts`. Reports go to `import-reports/` (git-ignored). Re-running `--apply` creates nothing new. Rows naming SA Rawther Spices P Ltd are skipped and not stored.
