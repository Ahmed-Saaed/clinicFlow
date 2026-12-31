# ClinicFlow

## Stack

- **Language / Runtime**: TypeScript (strict mode, `noUncheckedIndexedAccess`), Node 22 LTS
- **Framework**: Next.js 16 (App Router + Route Handlers), React 19
- **Database & ORM**: PostgreSQL 17 (Neon EMEA in cloud, Docker Compose locally), Prisma 6 (`DATABASE_URL` pooled, `DIRECT_URL` direct)
- **Key dependencies**: Tailwind CSS 4, Zod 4, Pino (redacted JSON logs), `date-fns` + `@date-fns/tz`; Better Auth, Inngest, `next-intl`, and `shadcn/ui` arrive in their respective features
- **Hosting**: Vercel (`fra1` EMEA)
- **Package manager**: `pnpm` (pinned in `package.json`, Prisma build scripts allowed in `pnpm-workspace.yaml`)

## Build approach

**Skateboard**: ship the smallest complete product a real clinic can use first (Release 1 appointment reminders and desk screen), then grow it release by release.

## Git

- integration: on
- branch prefix: feat/
- commit: per-milestone

## Commands

```bash
# Install
pnpm install

# Dev server
pnpm dev

# Lint, format, typecheck, test & build
pnpm lint
pnpm format:check
pnpm typecheck
pnpm test
pnpm test:integration
pnpm check
pnpm build

# Database migrations & demo seed
pnpm db:migrate
pnpm db:seed
```

## Tooling

- **Lint & format**: ESLint (Next.js flat config) + Prettier
- **Pre commit**: Husky + `lint-staged` running lint, format, and typecheck
- **Testing gate**: Vitest (unit and integration) + Playwright (key Arabic RTL and English LTR UI flows)
- **CI**: GitHub Actions on push and pull request (lint, typecheck, test, build)

## Specs

Stored in `docs/specs/`. Format: `docs/specs/NNNN-title/index.md` (with `rationale.md` and `verify.md`) or `docs/specs/NNNN-title.md`.

## Rules

- **Clean Architecture boundaries**: keep `src/app/` (pages and thin Route Handlers) separate from `src/server/services/` (domain rules and transactions), `src/server/db/` (Prisma client and tenant context), and `src/server/lib/` (env, logger, HTTP envelope, Cairo time). Route Handlers validate inputs, check auth and tenant context, call a service, and return `{ error: { code, message, requestId } }` on failure.
- **Strict TypeScript**: no `any`, exhaustive types, `noUncheckedIndexedAccess` enabled, and lazy Zod validation in `src/server/lib/env.ts` so `next build` passes without live secrets.
- **Plain language comments**: add clear, plain language comments on modules, functions, schemas, and key logic steps so every part of the codebase is easy to follow (mirrors `AGENT.md`).
- **Zero clinical data & tenant isolation**: ClinicFlow is an operations tool, never an EMR; every clinic record carries `clinic_id` derived from server session membership, never client input.
- **Money, time, and privacy**: store money as integer EGP minor units (never floats), store timestamps in UTC and render in `Africa/Cairo`, and keep patient names, phones, and supplier quotes out of logs and error responses.
- **Database access & schema discipline**: use `getTenantDb(ctx)` in `src/server/db/tenant.ts` for all clinic scoped queries (reserving `getSystemDb()` in `src/server/db/prisma.ts` for auth, webhook lookup, health checks, and seeds), use `toClinicLocalDate` for clinic calendar `DATE` columns and `normalizePhoneE164` / `hashPhoneForTombstone` (`TOMBSTONE_HMAC_SECRET`) for patient phones, and always evolve the schema via `prisma migrate` (never `prisma db push`) so custom SQL `CHECK` constraints and partial unique indexes stay intact.

## Agent skills

- [prisma-client-api](.agents/skills/prisma-client-api/): `prisma/skills`, Prisma Client queries, transactions, and typing
- [prisma-cli](.agents/skills/prisma-cli/): `prisma/skills`, Prisma schema generation and migrations
- [better-auth-best-practices](.agents/skills/better-auth-best-practices/): `better-auth/skills`, Better Auth integration with Next.js and Prisma
- [better-auth-security-best-practices](.agents/skills/better-auth-security-best-practices/): `better-auth/skills`, session security and access control guardrails
- [vitest](.agents/skills/vitest/): `antfu/skills`, Vitest configuration, unit tests, and integration tests
- [vercel-react-best-practices](.agents/skills/vercel-react-best-practices/): `vercel-labs/agent-skills`, Next.js and React performance conventions
- [vercel-composition-patterns](.agents/skills/vercel-composition-patterns/): `vercel-labs/agent-skills`, scalable React component composition
- [deploy-to-vercel](.agents/skills/deploy-to-vercel/): `vercel-labs/agent-skills`, Vercel preview and production deployments
- [shadcn](.agents/skills/shadcn/): `shadcn-ui/ui`, accessible UI component setup and styling
- [neon-postgres](C:/Users/Ahmed/.gemini/config/skills/neon-postgres/): `neondatabase/agent-skills`, Neon pooled vs direct connections, branching, and Postgres diagnostics

MCP servers: Neon (connected), Vercel (recommended)

## Context files

<!-- Nested AGENTS.md files are listed here as they are created -->

_Drafted by /audit from the repo, worth a quick human pass. Edit freely: once a line stops matching this draft, later runs treat it as curated and will flag rather than overwrite it._
