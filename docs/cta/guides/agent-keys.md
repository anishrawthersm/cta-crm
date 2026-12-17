# Keys for agents, and what a "yes" covers

CTA's purchase and sales agents talk to the CRM in two places: the engine's internal API (queueing messages, posting partner enquiries, reading delivery status) and the app's command layer ("Talk to CRM", the `crm-command` tool). This guide covers the keys for the first and the approval rules for the second (spec R-4-8, R-4-10, R-8.3-3).

## Give each agent its own key

Until now every caller used the one shared `CTA_INTERNAL_API_TOKEN`. That token still works, with every permission, so nothing already set up breaks. New agents should get their own key instead: it belongs to one workspace, has only the permissions it needs, runs out on a set date, and can be switched off on its own.

On the server, in `packages/twenty-cta`:

```sh
yarn agent-keys create --workspace <workspace uuid> --name purchase-agent --scopes enquiries:write,read-only --by anish --days 90
```

The key is printed once. Copy it into the agent's secret store straight away; the CRM keeps only a fingerprint (SHA-256 hash) and cannot show it again. If it is lost, revoke it and make a new one.

| Scope | Lets the key |
|---|---|
| `read-only` | read health, delivery and message status, campaign reports, AI spend, webhook subscriptions, the operator status and send settings |
| `enquiries:write` | post partner enquiries (`POST /internal/v1/enquiries`, still off until `CTA_API_ENQUIRY_ENABLED=true`) |
| `messages:write` | queue emails and WhatsApp or SMS messages (every send rule still applies at dispatch) |
| `suppressions:write` | add an address to the do-not-contact list |
| `verifications:write` | record ListClean results |
| `webhooks:manage` | create, read and change webhook subscriptions |
| `ai:use` | use the AI gateway for command planning and document reading (costs money) |
| `audit:read` | read the audit trail |
| `controls:manage` | pause and resume sends, and preview and publish send settings (see `operator-controls.md`) |

Supplier quotes are not an engine scope: agents record them through the app's command layer (`crm-command`) with their Twenty API key, under the approval rules below.

A suggested start: the purchase agent `enquiries:write,read-only`; a reporting dashboard `read-only`; whoever reviews agents `audit:read`. The CRM app itself needs `messages:write,suppressions:write,ai:use,read-only` (add `verifications:write` for whatever pushes ListClean results).

## See and revoke keys

```sh
yarn agent-keys list --workspace <uuid>
yarn agent-keys revoke --workspace <uuid> --name purchase-agent
```

`list` shows each key's scopes, status (active, expired, revoked), expiry and when it was last used. A revoked key is refused from the next request; the name can then be given to a new key. Keys last 90 days unless `--days` says otherwise (at most 366); make the new one before the old one runs out.

## What a refused call looks like

Every answer carries an `x-correlation-id` header (the caller's own, if it sent one). Refusals are problem details with a fixed `code` the agent can act on: `UNAUTHORIZED`, `KEY_EXPIRED`, `KEY_REVOKED`, `SCOPE_REQUIRED` (with `requiredScope`), `WORKSPACE_REQUIRED`, `VERSION_REQUIRED`, `VERSION_CONFLICT` (with `currentVersion`) and the `INVALID_...` codes. The full list of routes is in `docs/cta/internal-api.openapi.yaml`.

Changes to an existing record through the API (today: webhook subscriptions) need `If-Match` with the version from the last read. If someone else changed it in between, including through the webhooks CLI, the change is refused with `VERSION_CONFLICT`; read it again and reapply.

## The audit trail

Every call made with a valid key or the shared token, and every refusal of a known key, writes one row: which key, what action, which record, when, the result and the correlation id. Message bodies, addresses, keys and tokens are never written. Read it with an `audit:read` key:

```
GET /internal/v1/audit?key=purchase-agent&action=enquiries.create&from=2027-01-01T00:00:00Z&limit=50
```

Pages come newest first; pass `nextCursor` back as `cursor` for the next page. Calls with an unknown key are logged by the server, not written to the trail, so a stranger cannot fill it.

## Retire the shared token

Once every agent and the CRM app run on their own keys, set the app variable `CTA_INTERNAL_API_TOKEN` to the app's new key, then remove `CTA_INTERNAL_API_TOKEN` from the engine's environment. Until then, anything holding the shared token can do everything, so keep it out of agents.

## What a "yes" covers in the command layer

When the CRM proposes a change, the answer includes an `approval`: a fingerprint of the exact arguments shown, a fingerprint of what the preview said about the records (the revision), and when the proposal expires (30 minutes). An agent confirming by id must send that approval back unchanged with `confirm`. A "yes" typed in the chat answers the newest preview the same person saw.

The change is refused, and nothing happens, when:

- the stored arguments or the approval were changed after the preview;
- the proposal expired;
- the records it would touch changed since the preview (the CRM then shows the up-to-date preview to say yes to);
- the person or agent is no longer allowed to make that kind of change.

The app variable `CTA_COMMAND_ACTOR_LIMITS` sets the highest risk each account may carry out (`read`, `write` or `external`), for example `{"system": "write"}` so agents on a Twenty API key can record supplier quotes and enquiries but cannot send anything out. It is checked at the preview and again at the yes. Accounts not listed may do everything, as before.
