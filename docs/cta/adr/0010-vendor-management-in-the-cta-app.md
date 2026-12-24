# ADR 0010: Vendor management inside the CTA app

Status: proposed (24 December 2026).

## Context

The owner asked for an in-house vendor management system, fully integrated with this CRM, and gave a build guide that sketches a separate Python service. The CRM app already holds companies, products, supplier quotes, product documents, users and the command layer.

## Decision

- Build it as a module of the CTA app: `packages/twenty-apps/internal/cta-crm/src/vendors/`. No change to Twenty core.
- **One action engine.** Every change goes through `runVendorAction`: excluded-party check, request key and payload fingerprint, expected version, role check, the action's own rules, then one versioned write. The screens, the command panel and the import use the same engine.
- **One write holds the decision.** Twenty's API has no transaction across records. So state, version, request receipt and the decision text are saved in one compare-and-set update of the record. The `vendorDecision` row is written after it, under a unique key, and the daily run recreates any that are missing.
- **Approvals are sealed.** An approval stores a hash of what was approved. If anyone edits those fields later, by any route, the approval no longer counts.
- **Policy is data.** Requirements live in versioned `vendorPolicy` records. The default in code is used until the owner publishes his own.
- **People and roles** come from the app variable `CTA_VENDOR_TEAM`. Without it, nothing can be approved. API-key actors can prepare work but never approve it.
- Counters shared by several records (billed quantity, agreement ceiling) are reserved on the parent record first, keyed by the child's ID, so a retry reserves once.

## Consequences

- One database, one login, one permission model, and the existing backup covers vendors too.
- Files are stored by Twenty and not virus-scanned (EVD-01 stays open).
- An administrator with database access could still change history. Each decision carries a hash, so the daily check can show that a row was altered, not prevent it.
- The guide's separate service remains possible later: the rules in `src/vendors/domain` have no dependency on Twenty.
