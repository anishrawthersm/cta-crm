# ADR 0005 — AI gateway, budgets and usage ledger

Status: proposed with B3 · 6 December 2026

## Context

Spec §8 asks for a managed model gateway: model catalogue, versioned prompts, a usage ledger, atomic budgets, kill switches, fallback only on temporary failure, and manual workflows that keep working when AI is down. INSTRUCTIONS.md §3 and §6: Claude via the Anthropic API, `claude-sonnet-5-5` for routine work and `claude-opus-5-5` for drafting. The key is a server secret, and every call logs model, tokens and cost.

## Decisions

1. **Gateway lives in `packages/twenty-cta/src/ai`** and runs in the CTA worker, so the Anthropic key stays a worker secret (`env:CTA_ANTHROPIC_API_KEY`) and never enters Twenty or the browser.
2. **Tasks are typed and versioned** (`AiTask`): key, prompt version, model role, output schema (zod), prompt builder, and the fields checked for the excluded party. The first task is `enquiry-parse` (`enquiry-parse-v1`).
3. **Gates, in order:** global switch `CTA_AI_ENABLED` (off by default), per-task switch `CTA_AI_DISABLED_TASKS`, excluded-party check (nothing about SA Rawther Spices P Ltd is sent to a model), and a configured price for the model.
4. **Prices are operator configuration** (`CTA_AI_MODEL_PRICES`: per-model USD per million input and output tokens, effective date, source link). The agent did not know current prices for these model names, so none are hard-coded. A model without a price does not run.
5. **Budget reservation before every call.** `cta.ai_budget` holds one limit per workspace per month; `CTA_AI_DEFAULT_MONTHLY_BUDGET_USD` seeds it. The reservation locks the budget row (`FOR UPDATE`) and adds the conservative estimate: prompt characters ÷ 3 plus the full output allowance, times the attempt limit. Open reservations count at their reserved amount and finished runs at actual cost. No budget means deny.
6. **Ledger** `cta.ai_usage_ledger` (forced RLS): task, prompt version, model, status (reserved, succeeded, failed, refused, denied), tokens, cost, attempts, provider request ID, latency, error code, correlation ID. No prompt or output content is stored or logged.
7. **Failures:** one retry on transient provider errors (429, 529, 5xx, network); refusals and 4xx are final. Output that fails schema validation is rejected but its cost is still recorded.
8. **Use in the pipeline:** an enriching publisher adds `data.aiParse` to inbound email events before they go to the app's ingest route. A disabled, denied or failed result is attached as a status, and the event is still delivered, so the rule-based classifier keeps working.

9. **Company summaries** (`record-summary-v1`): a daily worker job reads recently changed companies with their enquiries, quotations, supplier quotes and activities, and writes `aiSummary`, `aiSummaryAt` and `aiSummarySource` (model, prompt version, run ID, cited record IDs). Citations not in the provided records are dropped. Excluded-party companies are never sent. A company whose last change was the summary write itself is skipped.

## Consequences

- AI is inert until Anish sets the key, prices and a monthly budget on the server.
- Evaluation against the 50 real enquiries (M2 exit) needs those settings and Anish's review. The rule-based classifier is the baseline to beat.
- Retrieval, approvals, quote drafting, summaries and follow-up ranking are follow-on B3 slices that reuse this gateway.
