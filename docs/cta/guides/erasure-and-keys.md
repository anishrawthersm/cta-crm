# Erasing a person and rotating the payload key

## Erasing a person from the CTA engine

When someone asks for their data to be removed, erase their email address and phone number from the CTA engine, then delete their Person, Enquiries and related records in Twenty (Twenty's own delete covers its records).

```bash
cd packages/twenty-cta
yarn data:erase --workspace <id> --email buyer@example.com --phone '98765 43210' --log /srv/cta-private/erasures.jsonl
```

What it does, in one transaction for that workspace only:

- Inbound mail and messages that mention the person: the stored payload is emptied and marked erased (encrypted payloads are decrypted to search them, so the payload key must be configured). Any not yet processed are quarantined.
- Events waiting in the outbox and webhook deliveries that mention them: the event data is replaced by `{"erased": true}`; webhook deliveries not yet sent are skipped.
- Emails and WhatsApp/SMS messages to or about them: recipient replaced by a short hash, text replaced by "[erased]", and any send still waiting is cancelled.
- Consent and suppression records keep their key but lose their evidence. This is deliberate: it is what stops an erased person who said STOP or unsubscribed from being contacted again.
- Web-form and API enquiries (C14): each decision row keeps its channel, outcome, reason and time, so the counts stay right, but loses the hashed email, the hashed client address and the post fingerprint, so nothing links it back to the person. The enquiry event itself is erased like any other outbox event; a phone typed with spaces or a leading 0 is still found when you erase by phone.
- Email verification results (C17) for the address are deleted.
- AI usage records hold only counts and costs, so nothing changes there.
- Nothing else the engine added in phase 2 holds a buyer's details: campaign sends are the email attempts above, service keys and the API audit trail record key names, paths and ids, and send-setting versions record CTA's own senders, campaign ids and the operator's name. Settings versions can never be edited, so do not type a buyer's details into a pause reason or note.

Running it again changes nothing. The command prints how many rows it changed in each place.

## The erasure log and restores

Every erasure is appended to the log file given with `--log`. The person's details in it are encrypted with the payload key, so the log is safe to keep, but keep it **outside the database and outside the backup bucket**: a restore brings back old data, and the log is how it gets erased again. After any real restore, run:

```bash
yarn data:replay-erasures --log /srv/cta-private/erasures.jsonl
```

## Rotating the payload encryption key

Inbound payloads are encrypted with AES-256-GCM using the first key in `CTA_PAYLOAD_ENCRYPTION_KEYS` (`id:base64,id2:base64`); older keys stay in the list so old rows can still be read.

1. Generate a new 32-byte key (`openssl rand -base64 32`) and put it **first** in `CTA_PAYLOAD_ENCRYPTION_KEYS`, keeping the old key after it. Restart the ingress and worker; new payloads use the new key.
2. Run `yarn keys:reencrypt --workspace <id>` for each workspace, then `yarn keys:report --workspace <id>` until it shows only the new key.
3. The old key can then be removed, except while erasure log entries still name it: keep it until those entries are no longer needed, or re-run those erasures with the new key in place.
