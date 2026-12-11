# Webhooks for other CTA engines

The CTA engine can tell other systems (the purchase agents, an ERP, a reporting job) about channel events as they happen, without them polling. Each subscription gets its own copy of every matching event, signed, retried and logged. Changes to CRM records themselves (a quotation won, a company edited) use Twenty's own webhooks in Settings, which this does not replace.

## What is sent

Events from the CTA engine: `comm.delivery.changed` (email, WhatsApp and SMS send status), `comm.message.received` (inbound mail and messages), `comm.consent.changed` (STOP, START, unsubscribe). Message text, subjects and addresses are left out unless the subscription is added with `--include-content`. Anything mentioning SA Rawther Spices P Ltd is never sent; it is recorded as skipped.

Each request is a POST of the CloudEvents envelope with these headers ([Standard Webhooks](https://www.standardwebhooks.com/) format):

- `webhook-id`: the event ID; the same event can arrive twice, so receivers keep the IDs they have seen
- `webhook-timestamp`: seconds since 1970
- `webhook-signature`: `v1,<base64 HMAC-SHA256 of "<id>.<timestamp>.<body>">`; two of them, space separated, while a secret is being rotated
- `x-cta-schema-version`

A receiver checks the signature and that the timestamp is within five minutes. `verifyWebhook` in `packages/twenty-cta/src/outbound/webhooks/webhook-signature.ts` is a reference implementation.

Answers 2xx mean delivered. 408, 429 and 5xx (or no answer) are retried with growing gaps up to 8 attempts; any other 4xx stops at once. Redirects are not followed.

## Managing subscriptions

Secrets are stored on the server as environment variables and referenced by name, never typed into a command.

```bash
cd packages/twenty-cta
yarn webhooks add --workspace <id> --name purchase-agent --url https://agents.example/cta --events 'comm.delivery.*,comm.consent.changed' --secret-ref env:CTA_WEBHOOK_SECRET_PURCHASE
yarn webhooks list --workspace <id>
yarn webhooks rotate --workspace <id> --name purchase-agent --secret-ref env:CTA_WEBHOOK_SECRET_PURCHASE_2
yarn webhooks finish-rotation --workspace <id> --name purchase-agent
yarn webhooks disable --workspace <id> --name purchase-agent
```

Only HTTPS addresses are accepted. Set `CTA_WEBHOOK_ALLOWED_HOSTS` (comma-separated) on the server to restrict where webhooks may go.
