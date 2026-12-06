# ADR 0003 — CTA data model and commands as a Twenty app

Status: proposed with B1 · 6 December 2026

## Context

INSTRUCTIONS.md §3 asks for custom objects defined as code via the Twenty SDK so upstream merges stay clean. ADR 0001 put CTA code under `packages/twenty-cta/`, but Twenty's app CI (`.github/workflows/ci-twenty-apps.yaml`) only discovers apps under `packages/twenty-apps/{internal,public}/`, and it installs each app into a real Twenty server and runs its tests there.

## Decisions

1. **The CTA data model is the Twenty app `packages/twenty-apps/internal/cta-crm`.** Objects: Product, Enquiry (the spec's Lead), Quotation, Supplier quote, Contract manufacturing job, Activity (`interaction`), Stage transition, Merge audit. Fields added to standard Company (party type, tier, source, GSTIN), Person (ListClean status, WhatsApp, preferred language) and Opportunity (`sourceEnquiryKey`, `stageVersion`). Twelve relations link them. Company country and state use Twenty's address field. The app gets Twenty's CI for free and is a new directory, so it is not a core edit.
2. **Domain rules live in the app** (`src/domain/`), written against a small `CrmGateway` port. Logic functions use a GraphQL implementation; unit tests use an in-memory one that mimics the Twenty behaviours the rules depend on. `packages/twenty-cta` keeps the platform pieces (ingress, outbox, connectors) from ADR 0002.
3. **Commands are separate from field edits** (spec §2.2): `convert-enquiry`, `transition-enquiry`, `transition-quotation` and `merge-records` logic functions, each with an authenticated HTTP route. Every guarded status change writes a `stageTransition` row that names the rules version it ran under.
4. **Twenty's API has no multi-record transaction, so correctness comes from constraints, not a transaction:**
   - *Convert once:* the opportunity's `sourceEnquiryKey` is a unique field holding the enquiry ID. A repeated or concurrent conversion hits the unique index and reuses the existing opportunity. The enquiry flips to `CONVERTED` with a compare-and-set.
   - *Version check:* `update<Plural>(filter: { id, stageVersion: { eq: expected } })` returns no rows when someone else changed the record first. Both behaviours were verified against a live Twenty server before the commands were written.
   - *Consequence:* a crash midway can leave a created buyer or contact without a converted enquiry. A retry reuses them (match by company name and contact email), so the result converges rather than duplicating. This deviates from the spec's "one transaction" wording; it is recorded here and in the PR.
5. **Merge wraps Twenty's native `merge<Plural>`** (field conflict priority, relation re-pointing, dry-run preview). The command adds validation, the excluded-party guard and a `mergeAudit` row holding the merged-away IDs, names, domains, GSTINs and emails. Twenty's merge needs soft delete across objects and destroy on the merged object, so the function role gets soft delete everywhere and destroy only on Company and Person.
6. **Raw GraphQL in the gateway.** Function bundles are built before Twenty regenerates the typed client for the app's own objects, so typed selections could miss them on a first install. The gateway sends GraphQL strings through `RestApiClient`, which handles URL and token resolution.
7. **Quantities use `NUMBER`, money uses `CURRENCY`.** Twenty rejects app-created `NUMERIC` fields. Money is stored as integer micros with a currency code, so it keeps fixed precision; kg quantities are rounded to grams.
8. **CSV import is plan-then-apply.** `planImport` maps headers through per-sheet aliases and validates every row. Blank cells never clear CRM data. Rows naming the excluded party are skipped and not stored. `applyImport` is idempotent: companies and products match by name, people by email, supplier quotes by sheet-and-row reference. The CLI defaults to a dry run.

## Consequences

- Upstream merges touch nothing in the app directory. Twenty's app CI runs lint, typecheck, unit tests and integration tests against both Docker Hub `latest` and the fork's own server build.
- The app's runtime dependencies are empty (build-time only), so the function executor installs nothing at run time.
- The `stageTransition` and `mergeAudit` objects are append-only by convention. Locking them against edits by human roles is a follow-up (B6, with workspace roles).
