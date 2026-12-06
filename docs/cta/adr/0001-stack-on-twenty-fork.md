# ADR 0001 — Build the specification on the existing Twenty fork

Status: accepted for the build · 6 December 2026

## Context

`docs/cta/spec/CRM_AI_Build_Specification.md` §4 proposes a greenfield stack (Next.js web, NestJS API, Temporal, pnpm, `apps/*` + `packages/*`). §14 says: if the repository already has a suitable stack, preserve working entry points and document deliberate stack changes. This repository is a fork of Twenty, which already provides NestJS, PostgreSQL, Redis, GraphQL + REST, workflows, AI agents, an MCP server and Gmail / Microsoft 365 sync.

## Decision

Keep Twenty as the base and map the spec onto it rather than starting a second codebase.

| Spec §4 element | In this repo | Note |
|---|---|---|
| `apps/web` (Next.js) | `packages/twenty-front` (React 18 + Vite) | No Next.js migration. Public preference centre and customer portal may be a separate small app under `packages/twenty-cta/` if Twenty's front cannot host unauthenticated pages cleanly. |
| `apps/api` (NestJS, `/api/v1`) | `packages/twenty-server` + CTA modules | Twenty exposes `/rest` and `/graphql`. CTA command endpoints (§12.2) live in a CTA module under `/api/v1/cta/...` or as Twenty app logic functions; record the choice per endpoint. |
| `apps/ingress` | CTA NestJS module with its own controller prefix, deployable as a separate process | Raw-body webhook verification, receipt persistence, prompt ack. |
| `apps/worker` + Temporal | Twenty worker (BullMQ on Redis) | Temporal is deferred. Durable send/reconcile flows use outbox + idempotent jobs + reconciliation tables. Revisit if workflow replay requirements (spec §4) cannot be met; that change needs Anish's approval. |
| pnpm | Yarn 4 + Nx | Upstream tooling kept for mergeability. |
| `packages/domain`, `contracts`, `connectors`, `ai`, `platform` | `packages/twenty-cta/src/{domain,contracts,connectors,ai,platform}` | One CTA package, sub-folders mirror the spec layout. |
| Forced RLS per tenant | Twenty uses a schema per workspace | Treat a Twenty workspace as the spec's tenant. Add RLS only for any shared CTA tables outside workspace schemas. AC-01 isolation tests must still pass. |
| Managed OIDC | Twenty auth (email, Google, Microsoft, SSO in enterprise files) | Do not copy commercial/enterprise files. |
| OpenTelemetry | Twenty's existing OTel hooks | Extend, do not replace. |

## Consequences

Upstream merges stay possible. Some spec items need adapters instead of native features (RLS, Temporal semantics, `/api/v1` naming). Any later move to the greenfield layout is a new ADR and needs Anish's sign-off. Every core file edit is logged in `docs/cta/core-changes.md`.
