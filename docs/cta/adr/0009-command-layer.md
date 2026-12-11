# ADR 0009: Command layer for non-technical owners

Status: proposed (B8, 7 December 2026). Review behind it: `docs/cta/b8-command-review.md`.

## Context

Anish (7 December 2026): the CRM must work with simple data input by non-technical SME owners, integrate with LLMs and work on command, with every function easy to use that way. The B0–B7 functions are sound but are reached through IDs, versions, routes, CLIs and long forms.

## Decision

### One entry point, one registry
- A single command endpoint in the CTA Twenty app, `crm-command` (`POST /s/command`). It takes `{ text, attachments?, confirm?: proposalId, answer? }` and replies in plain language.
- A **command registry** (`src/command/registry/`) lists every owner-facing function from the review. Each entry has a name, a plain description and example phrasings, a JSON Schema for its arguments, a risk level (`read`, `write`, `external`), a resolver that turns names into records, a preview sentence, an executor that calls the existing domain command, and an optional undo.
- The same registry is exposed three ways: the chat panel in Twenty, Twenty's AI agent and MCP server (the `crm-command` function is declared as a tool with `toolTriggerSettings`, so Claude, Cowork or any MCP client drives the same engine), and later WhatsApp or Telegram once a channel is chosen.

### Planning: LLM first, rules as a floor
- With AI on, the app sends the text and the registry's tool list to the twenty-cta AI gateway task `command-plan-v1` (Sonnet role; budgeted and ledgered like every other AI call). The model must answer with one tool call (`command`, `arguments`, `missing`) or a clarifying question. Its output is schema-validated and the arguments are re-validated against the command's own schema; the model never executes anything.
- Drafting tasks (email text, quote cover notes, sequence steps) use the Opus role. Models come from the gateway's model catalog, so another provider plugs in behind the same `TextModelProvider` interface.
- With AI off, missing a key or over budget, a **deterministic planner** (keyword and pattern rules over the same registry) handles the common commands, and the panel shows a guided menu plus a quick-add form with 3–4 fields. The CRM stays fully usable without AI.

### Preview, confirm, undo
- `read` commands run immediately.
- `write` commands are stored as a **proposal** (`commandLog` record, status PROPOSED) with a plain-language preview; nothing changes until the owner answers "yes" (or presses Confirm). Proposals expire after 30 minutes.
- `external` commands (send email or message, send a quote, push to the ERP, enroll a contact into a sequence with email steps) always need an explicit confirm, and still pass every existing guard: approval threshold and frozen terms, consent and suppression at dispatch, the excluded-party escalation (SA Rawther Spices: escalate, never act), the outbound switches and daily caps.
- Missing facts are asked back **one at a time** ("Which product?"), using the proposal as memory.
- Every command is logged: who, the original words, the planner used (model or rules), model, tokens and cost (from the gateway ledger), the preview, the result and an undo token. Creates can be undone (the new record is removed) while nothing depends on them; status changes cannot be undone, because they are audited transitions.

### Simple data input
All input becomes text plus structured hints, then goes through the same planner:
- typed or pasted text, and forwarded email or WhatsApp text;
- photo or PDF of a business card, supplier quote or invoice: the gateway's vision task `document-extract-v1` extracts fields, and the owner confirms the proposal;
- a messy spreadsheet: CSV/XLSX headers are matched with the import presets first, then by the model; the owner confirms the mapping once, and the existing dry-run import does the rest;
- a voice note: a `Transcriber` interface turns it into text. There is no default provider; until one is chosen the panel says voice is not set up.
- quick-add form: who, what product, how much, price. Everything else is defaulted.

### Language
English first. The planner prompt accepts Hindi and Malayalam input and answers in the owner's language; the deterministic rules are English only for now.

## Consequences
- The CTA app gains `src/command/` (registry, resolvers, planners, proposals, infeed), a `commandLog` object, the `crm-command` logic function, a chat-panel front component, a command-menu item and an agent definition.
- twenty-cta gains two gateway tasks (`command-plan-v1`, `document-extract-v1`) and an internal route to run a named AI task for the app, so budgets and the ledger stay in one place.
- Twenty's own AI chat can also use the tool, but CTA's budget and ledger cover only calls that go through the CTA gateway.

## Not in B8
Live voice transcription, WhatsApp or Telegram as a command channel (needs Anish's channel choice), Hindi or Malayalam deterministic rules, and undo for status changes.
