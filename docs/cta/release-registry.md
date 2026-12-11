# Release registry

Spec §12.1. One row per vendor, account, market and capability. Status is one of `planned`, `local_verified`, `sandbox_verified`, `pilot_verified`, `production_verified`, `blocked`. Credentials appear only as references (`env:NAME`), never values. Account owner for every external provider is Anish (the agent creates no accounts).

Last revised: 6 December 2026 (B4).

| Vendor / adapter | Capability | Market | Account / test identity | Credential reference | Status | Owner | Reason / next evidence |
|---|---|---|---|---|---|---|---|
| CTA synthetic `test-channel` | receive (webhook, signature, dedupe) | local | synthetic workspaces in tests | `env:CTA_TEST_WEBHOOK_SECRET` | local_verified | agent | `src/ingress/__tests__/duplicate-webhook.integration-test.ts` |
| Zoho Mail (IMAP, imap.zoho.com) for mail@centraltradeagency.com | receive, read-only (EXAMINE; never mark read, move, label or delete) | IN / .com DC | mail@centraltradeagency.com | `env:CTA_ZOHO_MAIL_COM_MAIN` | local_verified (GreenMail 2.1.3: stored once, no `\Seen` set, incremental, cursor reset) | Anish (enable IMAP, create app-specific password) | Live read-only probe against mail@ once the password is in the worker environment; envelope encryption of receipts first |
| Zoho Mail (IMAP, imap.zoho.in) for .co.in mailboxes | receive | IN / .in DC | info@, sales@centraltradeagency.co.in | planned | planned | Anish | B2 |
| Zoho Mail SMTP / API send | send from info@ and sales@ (disabled by default, per-mailbox switch) | IN | internal CTA recipients only | planned | planned | Anish | B2: fake SMTP tests; live check to internal addresses only after Anish turns the switch on |
| Zoho ZeptoMail | ESP send, bounce/complaint webhook, unsubscribe | IN | none yet | planned | planned | Anish (account, domain verification) | B2: adapter against local fake; sandbox needs account |
| Amazon SES | ESP send and event feedback | ap-south-1 | none yet | planned | planned | Anish | B2: adapter against local fake |
| Anthropic Messages | text generation (`claude-sonnet-5-5` routine, `claude-opus-5-5` drafting) | — | CTA workspace key | `env:CTA_ANTHROPIC_API_KEY` | local_verified (adapter against fake responses; gateway, budget and ledger against Postgres) | Anish (key, prices from the pricing page, monthly budget) | Live smoke run of `enquiry-parse` on synthetic mail, then the 50-enquiry review |
| Gmail / Microsoft 365 (Twenty native sync) | mailbox and calendar sync | — | Farmicine later | — | planned | Anish | Upstream feature; enable for Farmicine when needed |
| Twilio Messaging | SMS receive, status callbacks, STOP/START consent | US, global | none | webhook auth token `env:` reference in `webhook_secret_ref`; `settings.publicWebhookUrl`, `settings.accountSid` | local_verified (signature algorithm checked against Twilio's documented example; inbound, status, STOP, mismatched account) | Anish (account, sender registration) | Sandbox: Twilio test number to an approved internal recipient; send path not built |
| Twilio Voice | calls | US, global | none | — | planned | Anish | Later B4 slice |
| Exotel SMS | receive, status callbacks, STOP/START and DND (NCPR) opt-out | IN | none | callback token `env:` reference in `webhook_secret_ref` | local_verified (fixtures) | Anish (Exotel account, TRAI DLT registration) | Trial account callback to the CTA ingress; outbound needs DLT entity, header and templates |
| Exotel Voice | calls | IN | none | — | planned | Anish | Later B4 slice |
| Meta WhatsApp Cloud API | receive, delivery statuses, STOP consent, 24 h service window, webhook challenge | IN, global | none | app secret `env:` reference in `webhook_secret_ref`; `settings.verifyTokenRef` | local_verified (fixtures: signature over raw bytes, challenge, dedupe, statuses, STOP) | Anish (Meta app, WABA, phone number, Embedded Signup) | Sandbox: Meta test number webhook; send, templates and media not built |
| Telegram Bot API | standard and business bot | — | none | — | planned | Anish | B5 |
| WeChat Official Account / WeCom | messaging, customer service | CN | none | — | planned | Anish | B5; needs PIPL review before any live use |
