# B6 Sales and service depth — part 2: sequences, renewals, ERP handoff (app)

Branch `cta/b6-workflows-erp`, stacked on `cta/b2-cases-sla`. Design: ADR 0008 on this branch.

## Delivered (laptop run, 7 December 2026)
- Versioned visual workflows: Twenty's native engine (drafts, active versions, pinned runs, run logs); no CTA rebuild.
- **Sequences:** `sequence` (one record per version, spec hash on publish) and `sequenceEnrollment` (pinned version, current step, next step time, history). `manage-sequence` (`POST /s/sequences/manage`, actions publish / revise / enroll / stop) and `advance-sequences` (hourly and `POST /s/sequences/advance`). Validation: forward-only branches, 20 steps max, merge fields `{{firstName}}` and `{{companyName}}` only, waits of 1–60 business days.
- **Email steps** go through the twenty-cta send gateway (application variables `CTA_INTERNAL_API_URL`, `CTA_INTERNAL_API_TOKEN` (secret), `CTA_INTERNAL_WORKSPACE_ID`, `CTA_SEQUENCE_SENDER_CONNECTION_ID`). Not configured → manual task. Sends stay off until Anish enables a sender in twenty-cta.
- **ERP handoff:** `export-order-requests` (`POST /s/orders/export`) returns a CSV batch of pending order requests (UTF-8 BOM, formula-safe); `record-erp-decision` (`POST /s/orders/decision`).
- **Renewals:** `create-renewals` (daily 07:30 IST and `POST /s/orders/renewals`); reorder cycle in `CTA_REORDER_CYCLE_DAYS` (default 90).

## Tests
| Check | Result |
|---|---|
| `yarn lint`, `yarn typecheck` | clean |
| `yarn test:unit` | 22 files, 97 pass (adds sequence validation, publish/enroll/advance/branch/stop rules, manual-task fallback, revise and pinning, CSV export batches, formula safety, ERP decisions, renewals) |
| Live-server tests (sequence publish/enroll/advance and CSV export; case intake to closed) | written; run in Twenty's app CI, not on the laptop (no Docker) |

## Waits on Anish
ERP target (Tally, Zoho Books, other) for a real adapter; a reorder cycle per product if 90 days is wrong; enabling a twenty-cta sender before sequence emails go out.
