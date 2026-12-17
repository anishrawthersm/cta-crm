# Stop sends, and see every setting change

One place to stop the CRM sending, see what it is holding back, and see who changed which send setting and when (spec R-7-4, R-2.1-5, R-11-1 in part).

## Stop everything in one command

On the server, in `packages/twenty-cta`:

```sh
yarn controls pause --workspace <workspace uuid> --all --reason "checking the price list" --by anish
```

From the next dispatch round nothing leaves: no email, WhatsApp or SMS, from any sender or campaign. Nothing is deleted or cancelled. Each held send waits with the reason `paused_workspace`, and goes on when you resume:

```sh
yarn controls resume --workspace <workspace uuid> --all --by anish
```

A resume releases the held sends straight away. A send that was already being handed to the provider when you paused may still go; everything after it waits.

## Narrower pauses

| To stop | Command (add `--workspace`, `--reason` and `--by`) | Reason shown on held sends |
|---|---|---|
| One channel | `yarn controls pause --channel email` (or `whatsapp`, `sms`, `telegram`, `wechat`) | `paused_channel` |
| One sender | `yarn controls pause --sender info@centraltradeagency.co.in` (or the connection id of a WhatsApp or SMS number) | `paused_sender` |
| One campaign | `yarn controls pause --campaign dec-price-list` | `paused_campaign` |

Resume with the same option. Pausing something already paused changes nothing and keeps the first pause's reason. Telegram and WeChat have no send path in the engine yet; a pause on them is recorded and will apply once they do. Campaign pauses apply to email, the only channel with campaigns.

The same controls are in the internal API for an agent or a dashboard, with a key that has the `controls:manage` scope (`yarn agent-keys create ... --scopes controls:manage`): `POST /internal/v1/operator/pauses` and `POST /internal/v1/operator/resumes` with `{ "scope": "workspace", "reason": "...", "actor": "anish" }`. A `read-only` key can look but not pause. See `docs/cta/internal-api.openapi.yaml`.

## See what is happening

```sh
yarn controls status --workspace <workspace uuid>
```

or `GET /internal/v1/operator/status`. It shows every live switch (all off unless set), every pause with who, when and why, today's external email count from info@ against the cap, the sends waiting by channel and reason (for example `paused_campaign`, `cta_daily_cap_reached`, `outside_promotional_hours`, or `not_checked_yet` for ones not yet due), and each connection's state, whether live sending is on, its from address, whether a credential is set and its last mail sync. It never shows keys, passwords, secret names, recipients or message text.

## Change a send setting: preview, then publish

Every run-time send setting is saved as a numbered version that is never edited afterwards, with who, when and a note. Today the run-time settings are the pause list and a lower daily cap on external email from info@:

```sh
yarn controls preview --workspace <uuid> --cap 10 --by anish
```

prints the old and new values and a preview id. Nothing changes until you publish it:

```sh
yarn controls publish --workspace <uuid> --preview <preview id> --note "slow start for the new list" --by anish
```

A preview lasts an hour. If anything was published or paused after it, publishing is refused; preview again so you see the real difference. The run-time cap can only lower the cap in `CTA_EMAIL_DAILY_EXTERNAL_CAP` (20 by default), never raise it. `--cap none` removes it.

Pauses and resumes skip the preview on purpose, because a stop must not wait; each is still saved as a version with its difference.

## Go back to an earlier version

```sh
yarn controls history --workspace <uuid>
yarn controls preview --workspace <uuid> --restore 3 --by anish
yarn controls publish --workspace <uuid> --preview <preview id> --note "back to version 3" --by anish
```

A restore is a new version with the old values (and says which version it came from); the versions in between stay as they were. Restoring can lift or add pauses, so read the preview. `--restore 0` goes back to the built-in defaults (no pauses, no lower cap).

## Settings that stay where they are

These are not versioned here. Change them in the server's environment (and restart), or for the app, in Twenty's settings:

- Engine switches and fences: `CTA_OUTBOUND_EMAIL_ENABLED`, `CTA_OUTBOUND_MESSAGING_ENABLED`, `CTA_WEB_ENQUIRY_ENABLED`, `CTA_API_ENQUIRY_ENABLED`, `CTA_AI_ENABLED`, `CTA_OUTBOUND_TEST_RECIPIENT_DOMAINS`, `CTA_OUTBOUND_TEST_RECIPIENT_PHONES`.
- CTA send rules: `CTA_EMAIL_DAILY_EXTERNAL_CAP`, `CTA_EMAIL_CAPPED_SENDERS`, `CTA_EMAIL_BLOCKED_SENDERS`, `CTA_EMAIL_INTERNAL_DOMAINS`.
- Website form: `CTA_WEB_ENQUIRY_*`; AI budgets and prices: `CTA_AI_*` (budgets also through `yarn ai:budget`).
- Each sender connection's from address, daily limit and live-send flag live on the connection itself.
- App variables in Twenty (application settings of the CTA app), such as `CTA_DIGEST_RECIPIENTS`, `CTA_DIGEST_SENDER_CONNECTION_ID` and `CTA_COMMAND_ACTOR_LIMITS`.
