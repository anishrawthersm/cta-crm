# B1 Core CRM — milestone status

Branch `cta/b1-core-crm` (from `claude/project-thread-4mwbe2`). Consolidated tracking stays in `docs/cta/BUILD_STATUS.md` and `docs/cta/requirements-to-tests.md` on the B0 branch, to avoid add/add conflicts between milestone branches cut from the same base.

## Delivered
- Twenty app `packages/twenty-apps/internal/cta-crm`: 8 objects, 10 standard-object fields, 12 relations, function role.
- Commands: convert enquiry once, guarded enquiry / quotation / opportunity transitions with version check and stage history, merge companies or people with audit.
- CSV import: presets for the four CTA sheets, dry-run planner, idempotent apply, CLI.

## Tests run
| Check | Result |
|---|---|
| `yarn lint` | 0 warnings, 0 errors |
| `yarn typecheck` | pass |
| `yarn test:unit` | 6 files, 30 tests pass |
| `yarn test` (integration, live `twentycrm/twenty-app-dev:latest`) | 2 files, 4 tests pass: convert once under a race and on repeat; quotation needs complete fields and rejects a stale version; merge relinks enquiries and writes audit; import dry-run, apply and re-apply without duplicates |
| `twenty app apply` on the same server | installs cleanly |
| `yarn import:csv --check-crm` against the test server | dry run reports 3 existing companies, 5 products and 5 quotes to create, 2 errors, 2 warnings, 1 excluded row |

## Requirements now covered (IDs from requirements-to-tests.md)
R-2.1-6, R-2.2-3, R-2.2-5 (merge + audit; steward queue planned), R-2.2-7, R-2.2-8 (quotation revisions; approval and PDF in B6), R-3-3, R-3-8 (stage history), R-10-2 (dry-run, idempotent apply, blank ≠ clear; rollback planned), R-10-3, R-8.1-3 (quantity normalisation part), AC-02 (convert once, versioned transitions, audit survives merge), AC-16 (import reconciliation part).

## Assumptions
- Real sheet headers were unavailable; presets use common spellings and synthetic fixtures. The first real import needs one look at the mapping report.
- "Ton" in enquiries and sheets means a metric tonne.
- Dates in sheets are day-first (Indian convention) unless ISO.
