# 0001. Adopt full stack Next.js, Neon PostgreSQL, Prisma, and Vercel

**Date**: 2026-12-31
**Status**: Accepted

## Summary

ClinicFlow will run as a single TypeScript web application built with Next.js, backed by Neon PostgreSQL through Prisma, and deployed on Vercel. Scheduled WhatsApp reminders and retries will run on Inngest, authentication will use Better Auth stored in your own database, and the interface will use Tailwind CSS, shadcn/ui, and next-intl for Arabic RTL (right to left) and English LTR (left to right) layouts. This keeps early shipping fast under the Skateboard approach with one codebase and one deployment, while clear server folders keep business rules and clinic tenant isolation easy to test and maintain.

## Decision

**Chosen option**: Option 1: Full stack Next.js monolith with Neon PostgreSQL, Prisma, Inngest, Better Auth, and Vercel.

Build ClinicFlow as a modular monolith (one deployable codebase with strict internal service boundaries) in TypeScript on Next.js App Router, Neon PostgreSQL, Prisma, and Vercel, adding runtime libraries incrementally only when each release needs them (basis: `docs/scope/scope.md`, `TECHNICAL_SPEC.md`, monolith first practice).

**Implementation skills**: `vercel-react-best-practices` (`vercel-labs/agent-skills`, `.agents/skills/vercel-react-best-practices/`) · `vercel-composition-patterns` (`vercel-labs/agent-skills`, `.agents/skills/vercel-composition-patterns/`) · `deploy-to-vercel` (`vercel-labs/agent-skills`, `.agents/skills/deploy-to-vercel/`) · `shadcn` (`shadcn-ui/ui`, `.agents/skills/shadcn/`) · `neon-postgres` (`neon`, global skill)

## Proposed stack

| Layer | Choice | Reason |
|---|---|---|
| Language & runtime | TypeScript (strict mode) on Node 22 LTS with `pnpm` | Strict type safety across UI, API, and database layers with fast, clean package installs and `packageManager` pinned to `pnpm` on Vercel (basis: `AGENT.md`). |
| Framework & API | Next.js 16 (App Router + Route Handlers) | One codebase and one deployment serves bilingual pages, server components, and REST API endpoints without running a second backend server (basis: `TECHNICAL_SPEC.md`, `docs/scope/scope.md`). |
| Primary database | Managed PostgreSQL 17 on Neon (EMEA region, staging and production) + Docker Compose `postgres:17-alpine` (local dev and tests) | Relational ACID guarantees, unique constraints for idempotency, and Neon branching in production paired with fast offline resets locally (basis: relational database default, `TECHNICAL_SPEC.md`). |
| ORM & migrations | Prisma 6 (standard TCP pooling via Neon PgBouncer `DATABASE_URL` + `DIRECT_URL`) | Clear schema definition, repeatable migrations, and interactive `$transaction` support across local Docker and Neon without HTTP adapter limitations, plus raw SQL escape hatches for complex reporting queries (basis: `TECHNICAL_SPEC.md`). |
| Authentication | Better Auth with Prisma adapter (installed in Release 1, feature 5) | Self hosted TypeScript auth storing users, sessions, and clinic memberships directly in Neon Postgres with zero per user vendor fees; public self signup will be disabled in favor of concierge clinic onboarding (basis: proven auth library practice, `docs/scope/scope.md`). |
| Background jobs & cron | Inngest (installed in Release 1, feature 7) | Runs natively with Vercel serverless functions, handles DST aware `Africa/Cairo` 18:00 schedules, bounded retries, and idempotent steps without managing a separate worker server; event payloads carry opaque IDs only (basis: serverless job orchestration). |
| UI & styling | Tailwind CSS 4 + `shadcn/ui` | Accessible components with logical CSS utilities (`ms`, `me`, `ps`, `pe`, `text-start`, `text-end`) so Arabic RTL and English LTR layouts work cleanly from day one (basis: `TECHNICAL_SPEC.md`). |
| Internationalization | `next-intl` | Clean Arabic (`ar`) and English (`en`) locale routing under `src/app/[locale]/`, message formatting, and direction switching in Next.js App Router, with middleware excluding `/api/*`. |
| Validation & timezone | Zod 4 + `date-fns` with `@date-fns/tz` | Runtime validation at every API boundary and lazy environment variable validation, plus safe UTC storage with `Africa/Cairo` display formatting (basis: `AGENT.md`). |
| Observability & logging | Pino (structured JSON logging with deep PII redaction) + `/api/health` | Fast JSON logs with `serverExternalPackages: ["pino"]` and deep redaction of patient names, phone numbers, and supplier quotes, paired with an application and database health endpoint (basis: `AGENT.md`, `TECHNICAL_SPEC.md`). |
| Testing | Vitest (unit and integration) + Playwright (browser workflows) | Fast native TypeScript test execution for tenant isolation and domain rules, plus real browser checks for bilingual RTL workflows (basis: `TECHNICAL_SPEC.md`). |
| Hosting & deployment | Vercel (pinned to `fra1` EMEA region, paired with Neon EU Postgres) | Zero configuration Next.js deployments, low latency to Egypt and Neon EU, instant preview URLs for clinic demos and portfolio reviews, and clean environment variable management. |

## Architectural boundaries and guardrails

These structural rules apply from the first scaffold commit onward:

- **Internal folder layout**:
  - `src/app/`: Next.js App Router pages, layouts, and thin HTTP Route Handlers under `src/app/api/`. Route Handlers only parse and validate inputs, check auth and tenant context, call a domain service, and map errors to HTTP status codes.
  - `src/server/db/`: Prisma client singleton (configured for Neon connection pooling) and the shared tenant context helper so every clinic query receives `clinic_id` from verified server session membership, never from client input.
  - `src/server/services/`: Modular domain services (appointments, reminders, materials, prices, approvals, audit) that own business rules and database transactions, testable directly in Vitest without HTTP.
  - `src/server/lib/`: Shared infrastructure helpers (Zod validated environment config in `env.ts`, redacted Pino logger in `logger.ts`, Cairo timezone helpers in `time.ts`).
- **Scaffold boundary (Skateboard discipline)**: Feature 1 installs only Next.js 16, TypeScript, Prisma 6, Tailwind CSS 4, Zod 4, Pino, `date-fns`, and `@date-fns/tz`, plus `docker-compose.yml` (`postgres:17-alpine` on port `5432` with a named volume and `pg_isready` healthcheck) and `GET /api/health`. Wire `prisma generate` into `postinstall` and `build`, and pin `packageManager` to `pnpm` in `package.json`. Reserve Vitest and Playwright for feature 2 (`Coding standards & tooling`), and defer `better-auth`, `inngest`, `next-intl`, and `shadcn/ui` components until their respective features begin.
- **Health endpoint contract**: `GET /api/health` executes a `SELECT 1` database check with a 5 second timeout (to absorb Neon cold starts). It returns HTTP `200` with `{ status: "ok", checks: { app: "ok", db: "ok" }, timestamp }` when healthy, or HTTP `503` with `{ status: "degraded", checks: { app: "ok", db: "error" }, timestamp }` when the database is unreachable. It never exposes raw database errors or stack traces.
- **Standard API error envelope and Pino serverless safety**: All API Route Handlers return errors as `{ error: { code, message, requestId } }` with a generated `requestId` header on every response. Configure `serverExternalPackages: ["pino"]` in `next.config.ts` and avoid `pino-pretty` worker threads in production. Pair deep Pino redaction paths (`*.phone`, `*.patientName`, `*.email`, `*.authorization`, `*.cookie`, `req.headers.authorization`, `req.headers.cookie`) with a safe error serializer that strips `err.meta` and raw webhook payloads.
- **Environment variables and lazy validation**: Document `DATABASE_URL` (pooled with `?pgbouncer=true` on Neon), `DIRECT_URL` (direct Neon connection for migrations), `LOG_LEVEL`, and `NODE_ENV` in `.env.example`. Validate `env.ts` with Zod lazily on first server read rather than eagerly at module import so `next build` succeeds in CI without live production secrets.
- **Future middleware and webhook boundary**: When `next-intl` is added, its routing proxy or middleware must exclude `/api/*` so locale redirects never break Meta webhook signature checks or Inngest callbacks. Webhook Route Handlers must read raw body bytes (`req.text()`) before JSON parsing. Vercel Preview Deployment Protection must be bypassed or scoped for preview webhook and Inngest routes.

## Consequences

**Positive**:
- One repository, one language, and one deployment target let a solo or small team ship Release 1 quickly and showcase live preview deployments for clinics and portfolio reviewers.
- Local PostgreSQL via Docker Compose gives fast, deterministic, offline test runs while Neon provides zero maintenance cloud Postgres and database branching for previews and production.
- Separating `src/server/services/` from `src/app/api/` preserves clean domain boundaries so an external API or dedicated worker can be extracted later without rewriting business logic.
- Avoiding Redis and a second backend server keeps monthly infrastructure cost near zero during early clinic pilots.

**Negative / tradeoffs**:
- Vercel serverless functions have cold starts, execution duration limits (`maxDuration`), and stateless execution. Long running work must run through Inngest steps rather than inside HTTP request handlers, and Prisma must use Neon pooled TCP connections (`DATABASE_URL` with `?pgbouncer=true` for runtime, `DIRECT_URL` for migrations). Neon scale to zero cold starts can add initial latency to `/api/health` or inbound webhooks unless the 5 second timeout and Neon compute settings are tuned before live pilots.
- Hosting in Neon EU and Vercel `fra1` sits outside Egypt; Egyptian Law 151 of 2020 requires explicit legal review for cross border personal data transfers before onboarding real clinic patients.
- Prisma adds a build step (`prisma generate`) and heavier query abstraction than raw SQL; complex reporting or aggregation queries (such as reminder measurement summaries) should drop to typed raw SQL where needed.
- Deferring full remote error tracking and product analytics until pilot traffic starts means early debugging relies on Vercel runtime logs and Pino structured output.

**Neutral**:
- Every future feature that touches clinic data will add its tables through Prisma migrations starting in feature 3 (Data model).
- `AGENT.md` currently exists at the repo root; `/audit` in feature 2 will establish root `AGENTS.md` from the real scaffolded code and align conventions.

## Follow-up

- [ ] `vercel-react-best-practices`, `vercel-composition-patterns`, `deploy-to-vercel`, `shadcn`, and `neon-postgres` conventions are not yet in root `AGENTS.md` `## Rules`; these apply across the project and belong at root level when `/audit` runs in feature 2.
- [ ] Connect the optional Vercel plugin (official Vercel MCP server) from the Marketplace card and configure the Playwright MCP server when you are ready for browser verification in Release 1.
- [ ] Note that `WesleySmits/agent-skills` (Prisma and Playwright community skill repo) failed to clone on Windows due to a trailing space filename in the upstream repository; Prisma and Playwright project rules can be captured directly in `AGENTS.md` during `/audit` instead.
- [ ] Design the core relational schema in feature 3 (`/architect data model`) with `clinic_id` on every tenant table, EGP minor units, UTC timestamps, idempotency keys, and an explicit enforcement mechanism (Postgres Row Level Security or a Prisma client extension) so tenant scoping cannot be bypassed by a forgotten `where` clause.
- [ ] In feature 5 (`/architect authentication & clinic workspace`), configure Better Auth with public self signup disabled (concierge clinic onboarding only) and map `ClinicMembership` roles, permissions, and notification preferences cleanly.
- [ ] Obtain qualified local legal advice for Egyptian Personal Data Protection Law No. 151 of 2020 (including cross border data transfer requirements for Neon EU and Vercel `fra1`) before storing any real clinic or patient data in production.

## Rationale

Reasoning, stack options, and verified references: see [rationale.md](rationale.md).
