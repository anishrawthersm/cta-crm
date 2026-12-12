# Core changes log

Every edit to upstream Twenty core files (outside packages/twenty-cta/) is listed here with file, reason and PR.

| Date | File | Reason | PR |
|---|---|---|---|
| 2026-12-06 | `.gitignore` | Ignore `.env*` everywhere except `.env.example` and the two tracked upstream server test env files (INSTRUCTIONS.md §8) | B0 (branch `cta/b0-foundation`) |
| 2026-12-06 | `.github/workflows/ci-cta.yaml` (new) | CI for `packages/twenty-cta`: lint, typecheck, unit + integration tests on Postgres 16, secret scan, fork image fresh-install check | B0 (branch `cta/b0-foundation`) |
| 2026-12-12 | `.github/workflows/` cd-deploy-main, cd-deploy-tag, cd-storybook-ui, post-ci-comments, docs-i18n-pull, docs-i18n-push, i18n-pull, i18n-push, website-i18n-pull, website-i18n-push, visual-regression-dispatch, app-prod-parity-e2e-dispatch, ci-ai-catalog-sync, ci-dpa-subprocessors-sync, ci-mcp-catalog-sync, ci-server-integration-test-timings | Entry jobs run only when `github.repository == 'twentyhq/twenty'`: they need Twenty's own deploy, Crowdin, Okta and dispatch accounts and failed on every push and schedule in CTA's copy | C11 (branch `cta/b20-fork-ci-guard`) |
| 2026-12-12 | `.github/workflows/` ci-cli, ci-front (2 jobs), ci-merge-queue, ci-e2e-main | `runs-on` uses Twenty's larger runners only in twentyhq/twenty and `ubuntu-latest` elsewhere; the larger runners do not exist on CTA's account, so these jobs sat queued | C11 (branch `cta/b20-fork-ci-guard`) |
