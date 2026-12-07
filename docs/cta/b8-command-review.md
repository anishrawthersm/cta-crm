# B8 review: every CRM function, seen by a non-technical owner

Date: 7 December 2026. Scope: everything built in B0–B7 on the `cta/*` branches. For each function: what an owner would naturally say, what data it needs, what the CRM can infer or default, and what makes it hard to use today.

## Findings that cut across everything

1. **IDs and versions everywhere.** Almost every command takes a record ID and `expectedVersion`. An owner knows "the Hamburg quote" or "Ravi from Sami Labs", not a UUID. The command layer must resolve names to records (search, then ask "which one?" when several match) and read the current version itself.
2. **HTTP routes, not buttons.** Commands exist as authenticated routes (`/s/...`) and CLIs. There is no single place to "tell the CRM" something. The owner uses either Twenty's generic forms (many fields) or nothing.
3. **Long forms for simple facts.** Creating an enquiry by hand means about 10 fields; a supplier quote needs a `sourceReference` the owner has never heard of.
4. **Setup is engineering work.** Sending email, connecting a mailbox, AI keys and sequences are configured with SQL, environment variables or JSON.
5. **Good guards already exist.** Approval threshold, frozen terms, excluded-party escalation, consent and suppression, idempotency keys. The command layer must reuse them, never bypass them.

Risk levels used below: **read** (runs at once), **write** (preview, then "yes"), **external** (leaves the building: email, message, ERP, a quote to a buyer; always an explicit confirm plus every existing guard).

## Function by function

| Area | Function today | Owner would say | Data needed | Can be inferred / defaulted | Hard today | Risk |
|---|---|---|---|---|---|---|
| Enquiries | Ingest from mail@ (worker → `/s/enquiries/ingest`), classifier, AI parse | (automatic) "Any new enquiries?" | email | everything (classification, product, kg, destination) | Nothing to do, but no way to *ask* about them except views | read |
| Enquiries | Manual enquiry (Twenty form) | "Log an enquiry: Sami Labs wants 500 kg Ashwagandha 5% CIF Hamburg" | buyer, product, quantity + unit | kg conversion, source = manual, status NEW, buyer/contact matched by name or email | ~10-field form; no free text | write |
| Enquiries | `transition-enquiry` | "Mark the Sami enquiry as qualified / duplicate / not serious" | enquiry, target status, reason | enquiry from name + recency; version read automatically | needs ID + version + exact status code | write |
| Enquiries | `convert-enquiry` | "Turn the Sami enquiry into a deal" | enquiry; buyer and contact if new | buyer/contact from the enquiry; opportunity name | ID + version; new buyer/contact objects in JSON | write |
| Quotations | `draft-quotation` | "Draft a quote for the Sami enquiry at 15% margin in USD" | enquiry | margin 15%, validity 15 days, Incoterm from enquiry, FX from settings | route only | write |
| Quotations | `transition-quotation` (submit, approve, send, win, lose, revise) | "Send the Hamburg quote", "Approve it", "We won it", "Lost on price" | quotation, action, reason for lost/revise | quotation from buyer name; action from verb | ID + version + status codes; approval rules invisible until refused | send/win = **external**; others write |
| Quotations | Approval threshold, FX rates | "Quotes under 5 lakh don't need my approval" | number, currency rates | — | application variable in settings | write (owner only) |
| Quotations | `rank-follow-ups` (daily) | "Who should I chase today?" | — | — | runs, but only visible as a field on quotes | read |
| Supplier quotes | `record-supplier-quote` | "Ravi from Sami quoted Ashwagandha extract 5% at ₹2,450 a kg, 1 MT, ex-Bangalore" | supplier, product, price, currency | per-kg conversion, today's date, sourceReference generated from the message | sourceReference, exact field names; route only | write |
| Supplier quotes | price lookup | "What's the cheapest Bacopa extract quote this month?" | product, period | period default 90 days | no query tool | read |
| Companies / people | Twenty records, merge (`merge-records`) | "Sami Labs and Sami Laboratories are the same company" | two companies | survivor = older/more complete | IDs, survivor, dry run flag | write |
| Import | `yarn import:csv` (four presets) | "Here is my price sheet" (attach file) | file | preset and column mapping guessed from headers | CLI on a developer machine | write (dry run first) |
| Email | read-only mail@ sync | "Is mail@ connected?" | — | — | SQL to configure | read |
| Email | send path (B2) | "Email Ravi that the samples left today" | recipient, text | sender per purpose, signature, subject | internal API + switches; no draft/preview step | **external** |
| Email | suppression / preference centre | "Stop emailing x@buyer.com" | address | scope global | no owner command | write |
| Cases | `open-case`, `transition-case`, SLA sweep | "Open a complaint for Sami: lot 42 COA missing", "Close it, we sent the COA", "What's overdue?" | customer, subject; assignee; resolution | category and priority from words ("complaint" → HIGH quality), assignee = me | IDs, versions, codes | write |
| Messaging | WhatsApp, Twilio, Exotel, Telegram, WeChat inbound; consent ledger | "Did anyone message on WhatsApp?" | — | — | inbound only; nothing to ask | read |
| Sequences | `manage-sequence`, `advance-sequences` | "Follow up new buyers: price list now, chase in 3 days, then a call task" | steps in plain words, who to enroll | step JSON written by AI, merge fields | JSON steps by hand | publish = write; enroll with email steps = **external** |
| ERP | `export-order-requests`, `record-erp-decision` | "Give me today's orders for Tally", "Tally accepted order 42" | — / request, decision | batch | route only | export = write; push to ERP = **external** (later) |
| Renewals | `create-renewals` (daily) | "Which buyers are due to reorder?" | — | — | only as opportunities | read |
| AI | gateway, budgets, ledger | "How much has AI cost this month?", "Cap AI at $20" | — / amount | — | CLI | read / write (owner) |
| AI | company summaries, daily digest | "Tell me about Sami Labs", "Morning summary" | company / — | — | digest is a note; summary a field | read |
| Agents | read-only MCP access | (Claude, Cowork, purchase agents) | API key | — | setup script | read |
| Deployment | B7 scripts | (operator only) | — | — | — | not an owner command |

## What the command layer must therefore do

- Resolve names, emails and "the last one" to records, and fetch versions itself.
- Accept free text, forwarded email or WhatsApp text, business card / quote / invoice photos and PDFs, messy spreadsheets and voice notes, and turn each into the same command proposals.
- Ask for one missing fact at a time, never a form.
- Preview every write in plain words and wait for "yes"; external actions always need an explicit confirm and still pass every existing guard.
- Log who asked, what ran, which model and cost, and offer undo where the action is reversible.
- Keep working with AI switched off: a guided menu and a quick-add form cover the common commands.
