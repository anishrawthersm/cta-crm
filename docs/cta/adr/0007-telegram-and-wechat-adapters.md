# ADR 0007: Telegram and WeChat/WeCom adapters

Status: accepted (B5, 7 December 2026)

## Context

Spec §6.7 and §6.8 need Telegram standard and business bots, the WeChat Official Account, WeChat Customer Service via WeCom and WeCom Customer Contact. No provider account exists, so B5 builds and tests against fixtures only.

## Decision

- **Telegram (`telegram-bot`)** verifies `X-Telegram-Bot-Api-Secret-Token` (timing-safe) and dedupes on `update_id`. Unsubscribed update types are acknowledged and dropped so Telegram stops retrying. Group messages are kept only for `settings.authorizedGroupIds`. `/start <token>` emits `comm.identity.link_requested`; usernames are hints only. Business connections emit `integration.connection.changed` with `canReply`; business messages carry a 24-hour reply window; deletions emit `comm.message.deleted`. Every event has `aiAllowed: false` until an approved Telegram data policy exists. `sendTelegramMessage` maps `retry_after`, but no dispatcher calls it yet.
- **WeChat (`wechat-official-account`)** accepts safe mode only: plaintext mode signs the query but not the body. It checks `msg_signature`, a 5-minute timestamp window, AES decryption and that the receiver ID equals `settings.appId`, and dedupes on `MsgId` or an event composite key. XML is parsed by a flat parser that refuses DOCTYPE and entities. OpenIDs are scoped per account in consent keys (`wechat:<appId>:<openId>`).
- **WeCom Customer Service (`wecom-customer-service`)** decrypts the URL-check echo, verifies callbacks bound to `settings.corpId`, and turns `kf_msg_or_event` into `integration.sync.requested`. `fetchWecomKfPage` pulls one `kf/sync_msg` page; the caller advances the cursor only after commit.
- **Contract changes:** adapters may declare a fixed `acknowledgement` body (WeChat treats anything but `success` as a failure); `AuthorizedReceipt` and `SubscriptionChallenge` carry non-secret connection settings; the consent ledger accepts Telegram and WeChat contact points.

## Not done

Telegram media download and scanning, the 24-hour gap display after outages, and Telegram send dispatch. WeChat service replies and UnionID binding. WeCom cursor persistence, the access-token cache, `send_msg`, assignment and handoff. WeCom Customer Contact. A PIPL review comes before any live China-facing use.
