# B2 Email and service — part 2: email enquiry ingest

Branch `cta/b2-enquiry-ingest`, stacked on `cta/b1-core-crm` (it extends the CTA app). Part 1, the read-only Zoho Mail connector, is `cta/b2-zoho-imap` (stacked on B0). Consolidated tracking: `docs/cta/BUILD_STATUS.md` on the B0/B2-connector branches.

## Delivered
- Deterministic enquiry classifier (INSTRUCTIONS.md §6): ESCALATE (excluded party first, then legal or regulatory wording), NOISE (CTA's own mailboxes, automated or bulk, no intent), PORTAL_BROADCAST, CM_ENQUIRY, ENQUIRY, QTY_UNSTATED. Extracts source (IndiaMART, ExportersIndia, website form, email), catalogue product (never guesses between several), spec, quantity → kg and Incoterm destination. Every decision stores its reasons.
- `ingest-email-enquiry` logic function on `POST /s/enquiries/ingest`, called by the CTA worker. One enquiry per email (unique `sourceMessageId`). Resends with a new Message-ID inside 7 days become `DUPLICATE` (same sender + product + kg). Known contacts are linked with their company. Noise is not stored. Excluded-party mail stores only an escalation marker, no sender or content. Nothing is ever replied to.
- Enquiry fields: `sourceMessageId` (unique), `senderEmail`, `bodyExcerpt`, `classificationReason`.
- Fix on B1: commands accept HTTP route payloads (`{ body, headers }`) as well as direct execution.

## Tests run
| Check | Result |
|---|---|
| `yarn lint`, `yarn typecheck` | clean |
| `yarn test:unit` | 46 tests pass (classifier 8, ingest 6, plus B1) |
| `yarn test` on live `twentycrm/twenty-app-dev:latest` | 7 tests pass, including the ingest route recording a redelivered email once and every command over its HTTP route |
| End-to-end demo (GreenMail → CTA worker sync, normalize, relay → app route → Enquiry) | Enquiry created: ENQUIRY, 2000 kg, destination Rotterdam, sender linked; the mail server shows no flags on the message afterwards |

## Assumptions
- Ingest links existing contacts only and does not create companies from every email; conversion creates them. This keeps one-off senders from cluttering Companies.
- IndiaMART "BuyLead" mails are broadcasts to many suppliers (PORTAL_BROADCAST); direct "Enquiry for …" mails are enquiries.
- The 7-day duplicate window is a starting value; adjust after the first 50 real enquiries are reviewed (M2 exit).
