# Read-only CRM access for Claude and other agents (MCP)

INSTRUCTIONS.md §3 and M6: Claude chat, Cowork and the platform agents read CTA CRM through Twenty's built-in MCP server, read-only first.

## What Twenty provides
- Endpoint: `POST <SERVER_URL>/mcp` (Streamable HTTP). Authentication: `Authorization: Bearer <API key>` or OAuth.
- Tool modes: default (generic, about 118 tools including `search_records`), `?mode=meta` (9 tools: `learn_tools`, `execute_tool`, `search_records`, …), `?mode=direct` (one tool per object and operation, about 400).
- Tools are filtered by the API key's role. A role with read-only object permissions gets the `find_*`/`search_*` tools for every object, including the CTA objects (enquiries, quotations, supplier quotes, products).

## Set up a key
Run once, as an admin, from `packages/twenty-apps/internal/cta-crm`:

```bash
TWENTY_API_URL=https://<crm host> TWENTY_API_KEY=<admin API key> \
  yarn setup:read-only-agent --name "Claude read-only" --expires 2027-06-30
```

The script:
1. Creates (or reuses) the role **AI agent (read-only)**: read all records; no create, update, delete, settings or tool access; assignable to API keys and agents only.
2. Creates an API key with that role and an expiry date.
3. Lists the MCP tools the key can see and, for every object with an advertised write tool, attempts a write with the new key.
4. Prints the MCP client configuration (`{"mcpServers": {"cta-crm": {"url": ".../mcp", "headers": {"Authorization": "Bearer ..."}}}}`) only if every attempted write was refused. Otherwise it revokes the key and exits with an error. The token is shown once and never written to disk; store it in the agent platform's secret store, never in chat or git.

Revoke a key in Settings → APIs & Webhooks, or with the `revokeApiKey` metadata mutation; Twenty has no hard delete for API keys.

## Known Twenty behaviour (checked 7 December 2026 against twentycrm/twenty-app-dev:latest)
With the read-only role, the MCP tool list still advertises update and delete tools for four system objects: **attachment, calendarEventTarget, callRecording, messageThreadTarget**. Explicit per-object deny permissions do not remove them, because Twenty derives those objects' tool exposure from the parent records.

**Calling them is refused.** With the read-only key, every write on these objects returned `FORBIDDEN … records of "<object>" are not writable through the API`. A real attachment created by an admin was unchanged after an attempted update and delete. Writes on business objects (companies, enquiries and the rest) are refused the same way.

So the gap is in the advertised tool list, not in data access: an agent may try those tools and get a permission error. The setup script re-checks this on every run and refuses to issue a key if any write is ever accepted. Report the tool-list mismatch upstream (twentyhq/twenty) when convenient.

Layout tools (views, view fields, filters, sorts, navigation menu items: 20 tools) are also visible. They change UI layout, not CRM records, and are reported by the script but not blocked.

## Before giving a key to an agent
- Prefer `?mode=meta` for chat clients: fewer tools, same data.
- Excluded-party data: the CRM never stores SA Rawther Spices P Ltd content (ingest, import and drafting all refuse it), so a read-only agent cannot retrieve it.
- Give each agent its own key with an expiry, so access can be revoked per agent.
- Write access for purchase agents goes through `POST /s/supplier-quotes` with a separate key whose role allows only Supplier quotes, Companies and Products (see `docs/cta/status/b6-sales-depth.md`), never through MCP.
