# Enquiries from the website form and from partners

Enquiries can reach the CRM three ways: by mail (as before), from the enquiry form on the CTA website, and from a partner or agent system posting to the CRM. All three go through the same classifier, product match and duplicate check, and new enquiries are given an owner by the routing rules (`enquiry-routing.md`). The website form path and the partner path are both **off** until switched on; nothing on the CTA website changes until someone points its form here.

## Turning it on (once the CRM is hosted)

Set these in the server's `prod.env` and restart `cta-ingress`:

| Setting | What it does |
|---|---|
| `CTA_WEB_ENQUIRY_ENABLED=true` | Opens `POST /public/enquiries` for the website form. Off: every post is answered `DISABLED`. |
| `CTA_WEB_ENQUIRY_WORKSPACE_ID` | The CRM workspace the form's enquiries go into. |
| `CTA_WEB_ENQUIRY_ALLOWED_ORIGINS` | The website's own address(es), comma separated, e.g. `https://www.example.com`. Posts from any other page are refused. Leave empty only if the website's own server forwards the form (no browser origin). |
| `CTA_WEB_ENQUIRY_CONSENT_TEXT_VERSION` | A name for the wording next to the consent box, e.g. `consent-2027-01`. Change it whenever the wording changes. |
| `CTA_WEB_ENQUIRY_MAX_PER_IP_PER_HOUR` | Default 5 posts per visitor address per hour. |
| `CTA_WEB_ENQUIRY_MAX_PER_EMAIL_PER_DAY` | Default 3 posts per email address per day. |
| `CTA_WEB_ENQUIRY_MAX_BODY_BYTES` | Default 16384. Larger posts are refused. |
| `CTA_WEB_ENQUIRY_PROXY_HOPS` | Proxies in front of the ingress whose `X-Forwarded-For` is trusted; 1 in the production compose (Caddy). |
| `CTA_API_ENQUIRY_ENABLED=true` | Opens `POST /internal/v1/enquiries` for partner and agent systems. |

The production Caddyfile already sends `/public/enquiries` to the ingress. `/internal/*` stays closed to the internet, so a partner system outside the server can use the API path only once Anish decides how to expose it (it uses the same `CTA_INTERNAL_API_TOKEN` as the other internal routes).

## Pointing the website form at it

The form posts to `https://<crm address>/public/enquiries`, either as JSON (`fetch` with `content-type: application/json`, then show the site's own thank-you message) or as an ordinary form post (`application/x-www-form-urlencoded`).

| Field | Required | Notes |
|---|---|---|
| `name` | yes | up to 200 characters |
| `email` | yes | |
| `product` or `message` | at least one | message up to 5000 characters |
| `company`, `phone`, `country`, `quantity` | no | quantity as typed, e.g. `500 kg`; country is used as the destination when the message names none |
| `consent` | no | the consent checkbox; `true`, `on`, `yes` or `1` means ticked. Ticked records a marketing opt-in in the consent ledger; unticked records nothing (it is not an opt-out). |
| `consent_text_version` | no | overrides `CTA_WEB_ENQUIRY_CONSENT_TEXT_VERSION` |
| `utm_source`, `utm_medium`, `utm_campaign` | no | taken from the page address when not sent |
| `page_url`, `referrer` | no | the page the form is on and `document.referrer`; only the address without its query string is stored |
| `website` | must be empty | the spam trap: put it in the form hidden from people (e.g. off-screen, `tabindex="-1"`, `autocomplete="off"`). Bots fill it in. |

## Answers

| HTTP | `code` | Meaning |
|---|---|---|
| 202 | `ACCEPTED` | Taken; `submissionId` names it. The enquiry appears in the CRM once the worker hands it over. |
| 200 | `DUPLICATE` | The same post was already taken in the last 7 days; nothing new is created. |
| 404 | `DISABLED` | The switch for this path is off. |
| 503 | `WORKSPACE_NOT_CONFIGURED` | No workspace set (form) or no valid `x-cta-workspace-id` (API). |
| 401 | `UNAUTHORIZED` | API path without the right token. |
| 413 | `BODY_TOO_LARGE` | Over the size cap. |
| 415 | `UNSUPPORTED_CONTENT_TYPE` | Not JSON or an ordinary form post. |
| 400 | `INVALID_BODY` | A field is missing or malformed; `detail` names it. |
| 403 | `ORIGIN_NOT_ALLOWED` | Sent from a page not in `CTA_WEB_ENQUIRY_ALLOWED_ORIGINS`. |
| 422 | `SPAM_HONEYPOT` | The hidden field was filled in. |
| 429 | `RATE_LIMITED_IP`, `RATE_LIMITED_EMAIL` | Too many posts; `retry-after` says how long to wait. |

Every decision, refusals included, is kept in `cta.lead_submission` with its reason code. The visitor's address and email are stored there only as hashes, enough to count and compare.

## Partner and agent posts

Same fields as the form (the `website` trap is ignored), plus an optional `external_id`: the partner's own reference, so a resend with the same reference is a `DUPLICATE` even if other fields changed. Send `authorization: Bearer <CTA_INTERNAL_API_TOKEN>` and `x-cta-workspace-id: <workspace>`. The per-email limit applies; the per-address limit does not. The enquiry's source is **Partner API**.

## What the CRM records

One enquiry per accepted post, with source **Website** or **Partner API**, the classifier's verdict and reasons, the matched product and quantity, the campaign source, medium and name, the form and referrer pages, and the consent outcome. A seller pitching CTA through the form is ignored as noise, exactly as by mail; anything naming an excluded party is recorded only as an escalation, without its content. The same buyer, product and quantity again within 7 days, by mail or form, is marked **Duplicate**.
