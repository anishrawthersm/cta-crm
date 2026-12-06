# B3 Managed AI — part 2: AI parse in enquiry ingest

Branch `cta/b3-ai-enquiry-parse`, stacked on `cta/b2-enquiry-ingest`. Part 1 (gateway, ledger, budgets, `enquiry-parse-v1` task) is `cta/b3-ai-gateway` (stacked on `cta/b2-zoho-imap`); see ADR 0005 there.

## Delivered
- `applyAiParse`: a confident (≥ 0.7) AI parse sets classification, quantity → kg, spec and destination. Rules stay authoritative for safety: escalation is never downgraded, AI can raise one, and AI alone never drops an email as noise. Every AI-influenced decision records model, prompt version, run ID, confidence and evidence in `classificationReason`.
- Ingest route reads `data.aiParse` from the worker's events. Without it, behaviour is unchanged.
- Fix: concurrent conversions that both create the same contact or company now reuse the first one. Found by the live-server race test (Twenty's unique person email); covered by a new unit test.

## Tests run
| Check | Result |
|---|---|
| `yarn lint`, `yarn typecheck` | clean |
| `yarn test:unit` | 51 tests pass |
| `yarn test` on live `twentycrm/twenty-app-dev:latest` (run twice) | 8 tests pass, including an AI-enriched event stored with 2000 kg, Dubai and the AI trace |

## Added in hourly run 1
- Follow-up ranking: `rank-follow-ups` (daily 08:00 IST cron + `POST /s/quotations/follow-ups`), recency × value × tier with reasons, written onto sent quotations.
- Quote drafting: `draft-quotation` (`POST /s/quotations/draft`), DRAFT only, median recent INR supplier price + margin (default 15%), optional FX, basis recorded on `draftBasis`.
- Tests: 59 unit, 10 live-server integration pass.

## Added in large run 2
- Daily digest note (`daily-digest`, 08:15 IST cron + `POST /s/digest/daily`), one note per day refreshed on re-run.
- Company fields `aiSummary`, `aiSummaryAt`, `aiSummarySource`, written by the CTA worker's summary job (PR #6).
- Tests: 61 unit, 11 live-server integration pass.

## Not yet done in B3
Approvals for AI-proposed external actions (none exist yet; sending stays a human transition) and the evaluation suite against the 50 reviewed enquiries.
