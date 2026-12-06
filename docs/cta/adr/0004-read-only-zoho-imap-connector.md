# ADR 0004 — Read-only Zoho Mail connector over IMAP

Status: proposed with B2 · 6 December 2026

## Context

INSTRUCTIONS.md §5.1: the first mailbox is `mail@centraltradeagency.com`, the main enquiry inbox. It forwards to Stingo CRM, so CTA CRM must never mark mail read, move, label or delete it. Zoho runs separate data centres (`imap.zoho.com` for .com, `imap.zoho.in` for .co.in), and OAuth is per mailbox. Upstream Twenty now has native IMAP sync, but it opens folders with `SELECT` (read-write). Its fetches happen to use `BODY.PEEK` today, but nothing stops a future upstream change from setting flags.

## Decisions

1. **CTA connector `imap-mail` in `packages/twenty-cta`**, separate from Twenty's native sync, for mailboxes that must stay untouched. One connection per mailbox; settings hold host, port, username, folders and a batch size. The password is an `env:` credential reference (a Zoho app-specific password for now; OAuth per mailbox is a follow-up once Anish registers a Zoho client).
2. **Read-only is enforced at the protocol level, not just by convention.** Folders are opened with `EXAMINE` (`readOnly: true`). The session refuses to read a folder the server did not report as read-only. Fetches use `BODY.PEEK[]`. The only object CTA code gets is a `ReadOnlyImapSession` exposing `openFolder`, `messages` and `close`; it has no flag, move, copy, expunge or append methods.
3. **Cursor per folder** in `cta.sync_cursor` (`UIDVALIDITY` + last UID). The cursor advances only after the receipts it covers are committed. When `UIDVALIDITY` changes, the folder is re-read from the start and receipt dedupe absorbs the re-reads. Receipts dedupe on the Message-ID header (header block only), or folder + UIDVALIDITY + UID when there is no Message-ID.
4. **Plain-text IMAP is refused** except against a local test server (settings validation).
5. **Mail reaches the CRM through the existing pipeline** (ADR 0002). Receipt → `comm.message.received` envelope (parsed headers, text with HTML converted and tracker URLs dropped, attachment metadata only) → outbox → a publisher that POSTs to the CTA app route `/s/enquiries/ingest` (`CTA_TWENTY_API_URL`, `CTA_TWENTY_API_KEY`), with the event ID as idempotency key.

## Consequences

- Twenty's native IMAP or Gmail/Microsoft sync stays available for mailboxes where read-write is fine (Farmicine later).
- Tests run against GreenMail (`greenmail/standalone`). It proves messages are stored once and never get `\Seen`. GreenMail reuses `UIDVALIDITY` for recreated folders, which RFC 9051 forbids, so the reset path is tested with a scripted session against the real database.
- Receipt payloads now hold real mail once a live mailbox is connected. Envelope encryption of `inbound_receipt.payload` (ADR 0002) must land before `mail@` is switched on in production.
