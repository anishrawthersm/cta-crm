# ADR 0008: Workflows, sequences, renewals and ERP handoff

Status: accepted (B6, 7 December 2026)

## Context

Spec §2.5 asks for a versioned visual workflow editor with simulation, publish, pinned runs and per-run logs. Spec §2.3 asks for seller sequences with stop rules, and §5.3 for a reference ERP integration. Anish has not chosen an ERP yet (Tally, Zoho Books or other).

## Decision

- **Visual workflows: use Twenty's native engine.** Upstream Twenty already has a visual editor with draft and active versions, runs pinned to the version they started on, test runs and per-run logs. Rebuilding it in the CTA app would duplicate core and break upstream merges. CTA builds only what the native engine lacks for its rules: deterministic sequences with stop rules, approvals (B6 part 1) and handoffs.
- **Sequences** are CTA objects. A `sequence` record is one version (`<key>@<n>`, unique). Publishing validates the steps and freezes a spec hash. `revise` copies a published version into the next draft. Steps are `email`, `task`, `wait` (business days) and `branch` (`replied`, `has_open_quotation`). Branches may only jump forward, so no loops are possible. Enrollments pin one version and its hash; a changed definition stops them. Before every step the hourly run checks the stop rules (reply = an enquiry from the contact after enrollment; conversion = a CUSTOMER opportunity for the company). Each step and branch outcome goes into the enrollment history.
- **Email steps** are queued with the twenty-cta internal API using logical send ID `seq:<enrollment>:<step>`. twenty-cta re-checks consent, suppression, sender switches and the daily cap at dispatch, so the app never decides eligibility. Without a configured gateway the step becomes a manual task.
- **ERP:** an `ErpAdapter` port with a CSV reference adapter. Export stamps each pending order request with its batch (`export:csv:<batch>`), so no order lands in two batches and a batch can be downloaded again unchanged. Cells are protected against formula injection. `record-erp-decision` records ACCEPTED or REJECTED once; a conflicting answer moves the request to NEEDS_RECONCILIATION. A Tally or Zoho Books adapter will implement the same port and pass the same tests.
- **Renewals:** an accepted order creates one renewal opportunity (`sourceEnquiryKey = renewal:<orderRequestId>`) 14 days before its reorder cycle ends (default 90 days, application variable).

## Not done

A Tally or Zoho Books adapter, which waits on Anish's choice. Sequence steps for SMS, WhatsApp or chat, which wait on those send paths. Campaign audience snapshots and approval of campaigns. Forecast rollups, knowledge base and customer portal.
