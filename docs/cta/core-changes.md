# Core changes log

Every edit to upstream Twenty core files (outside packages/twenty-cta/) is listed here with file, reason and PR.

| Date | File | Reason | PR |
|---|---|---|---|
| 2026-12-06 | `.gitignore` | Ignore `.env*` everywhere except `.env.example` and the two tracked upstream server test env files (INSTRUCTIONS.md §8) | B0 (branch `cta/b0-foundation`) |
| 2026-12-06 | `.github/workflows/ci-cta.yaml` (new) | CI for `packages/twenty-cta`: lint, typecheck, unit + integration tests on Postgres 16, secret scan, fork image fresh-install check | B0 (branch `cta/b0-foundation`) |
