# 0001. Rationale: Stack and architecture

## Context

ClinicFlow is a multi tenant administrative operations SaaS for small private clinics in Egypt. It handles appointment reminders over WhatsApp, material stock and supplier price tracking, and insurance pre approval chasing, with zero clinical data stored anywhere in the system. Every screen must support Arabic RTL (right to left) and English LTR (left to right) layouts, display times in `Africa/Cairo` while storing UTC, and store money in integer minor units (EGP piastres).

The project follows a **Skateboard** delivery approach (`docs/scope/scope.md`): ship a small, complete appointment reminder product that a real Egyptian clinic can pilot first (Release 1), add a public landing page and interactive sandbox demo next (Release 2), and then expand to materials and insurance (Releases 3 and 4). The engineering team is small (solo builder targeting both paying pilot clinics and portfolio quality), so operational overhead, monthly hosting cost, and deployment simplicity are major forces.

Compliance and reliability constraints are active from day one. ClinicFlow must be designed for Egyptian Personal Data Protection Law No. 151 of 2020 readiness, enforce strict server side tenant isolation (`clinic_id` derived from authenticated membership), guarantee idempotent WhatsApp reminder sends and signed webhook handling, and keep all personal data out of logs. Without a settled stack and clear folder boundaries before scaffolding, early code would risk drifting into premature infrastructure sprawl or leaky tenant queries.

## Options considered

### Option 1: Full stack Next.js monolith with Neon PostgreSQL, Prisma, Inngest, Better Auth, and Vercel

A single TypeScript codebase using Next.js App Router and Route Handlers deployed to Vercel, backed by Neon PostgreSQL (with Docker Compose PostgreSQL locally) and Prisma ORM. Authentication uses self hosted Better Auth in Postgres, background reminders and retries run on serverless native Inngest, and the UI uses Tailwind CSS, `shadcn/ui`, and `next-intl` (basis: `TECHNICAL_SPEC.md`, monolith first practice, https://nextjs.org, https://neon.tech, https://www.prisma.io, https://www.inngest.com, https://better-auth.com, https://vercel.com).

**Pros**:
- One repository, one language, and one deployment target minimizes setup and operational overhead for a solo or small team.
- Matches `TECHNICAL_SPEC.md` recommendations (Next.js, TypeScript, Tailwind CSS, `shadcn/ui`, PostgreSQL, Prisma) with zero second server overhead.
- Inngest handles DST aware `Africa/Cairo` cron schedules and bounded retries natively on Vercel without running Redis or an always on worker server.
- Better Auth keeps all user and clinic membership data inside your own Neon Postgres database with zero per user fees.

**Cons**:
- Vercel serverless functions impose cold starts, execution duration limits, and require pooled database connections with Neon.
- Prisma adds a schema generation step and can be less ergonomic than raw SQL for complex multi table reporting queries.

### Option 2: Split Next.js frontend and NestJS REST API on Railway with BullMQ and Redis

Two separate TypeScript applications: a Next.js web frontend and a standalone NestJS REST API with PostgreSQL, Prisma, and BullMQ plus Redis for scheduled jobs, deployed as containers on Railway (basis: `TECHNICAL_SPEC.md`, https://railway.app, https://bullmq.io).

**Pros**:
- Always on container runtime removes serverless timeouts, cold starts, and connection pooling workarounds.
- NestJS enforces structured dependency injection and explicit REST API boundaries out of the box, and BullMQ gives full control over job queues.

**Cons**:
- Running two applications plus Redis plus a worker process triples deployment, configuration, and local startup complexity before the first clinic even pilots the product.
- Higher baseline monthly hosting cost for always on API, worker, and Redis instances compared to a serverless monolith.

### Option 3: Full stack TanStack Start with Drizzle ORM on Cloudflare Workers

A lightweight full stack TypeScript app using TanStack Start and Drizzle ORM deployed on Cloudflare Workers with Hyperdrive or Neon Postgres (basis: https://tanstack.com/start, https://orm.drizzle.team).

**Pros**:
- Very fast edge execution, minimal runtime overhead, and SQL first type safe queries with Drizzle ORM.
- Low hosting cost at high request volume.

**Cons**:
- Smaller ecosystem and fewer proven patterns for bilingual Arabic RTL SaaS setups and mature auth adapters compared to Next.js.
- Cloudflare Workers runtime compatibility can complicate Node specific libraries (such as Pino transports, Prisma engines, or crypto webhook helpers).

## Rationale

Option 1 fits ClinicFlow's constraints better than Options 2 and 3. Under the Skateboard approach, the highest risk is spending weeks wiring distributed infrastructure (a separate NestJS server, Redis, and a worker host in Option 2) before a single clinic confirms an appointment via WhatsApp. `TECHNICAL_SPEC.md` explicitly warns not to introduce a second server without a clear reason. A modular Next.js monolith on Vercel gets Release 1 and the Release 2 interactive portfolio demo live with instant preview URLs and minimal monthly cost.

Keeping internal boundaries strict (`src/server/services/` for domain rules, `src/server/db/` for Prisma and tenant context, thin handlers in `src/app/api/`) gives you the maintainability benefits of a layered backend without distributed system complexity. If ClinicFlow later reaches sustained traffic or heavy background throughput that outgrows serverless functions, the service layer can move into a standalone container without rewriting domain logic.

Pairing local PostgreSQL 17 in Docker Compose with Neon Postgres 17 in staging and production balances developer speed with cloud reliability: tests run fast and offline on your machine while production gets managed backups, EU Central hosting (paired with Vercel `fra1` to keep latency to Egypt low and avoid extra hops), and database branching. Using Prisma 6 over standard pooled TCP (`DATABASE_URL` with `?pgbouncer=true` plus `DIRECT_URL` for migrations) guarantees interactive `$transaction` support across both local Docker and Neon without HTTP adapter quirks. Choosing Inngest over BullMQ avoids operating Redis while still giving DST aware `Africa/Cairo` scheduling and idempotent retries for Meta Cloud API reminders, with opaque IDs only in event payloads so patient PII never leaves your database boundary. Choosing Better Auth over hosted per seat auth providers keeps clinic staff identity inside your own PostgreSQL database, simplifying concierge onboarding, multi tenant membership checks, and data governance under Egyptian Law 151 of 2020.

## References

**Project sources**:
- `docs/scope/scope.md` (Skateboard build approach, Beta workflow tier, Release 1 to 4 plan)
- `TECHNICAL_SPEC.md` (proposed stack baseline, multi tenant architecture principles, WhatsApp idempotency, observability)
- `AGENT.md` (TypeScript strict mode, zero clinical data, zero PII in logs, EGP minor units, UTC storage)
- Installed Agent Skills: `vercel-react-best-practices`, `vercel-composition-patterns`, `deploy-to-vercel`, `shadcn`, `neon-postgres`

**Practices & standards**:
- Monolith first architecture for small teams (extract services only when scale or team boundaries force it)
- Relational database as default primary store for multi tenant transactional SaaS
- Proven auth library over custom authentication
- Structured redacted JSON logging for PII safety

**Links** (web verified during Stage (c) landscape check):
- Next.js: https://nextjs.org
- Neon PostgreSQL: https://neon.tech
- Prisma ORM: https://www.prisma.io
- Vercel: https://vercel.com
- Inngest: https://www.inngest.com
- Better Auth: https://better-auth.com
- next-intl: https://next-intl.dev
- Pino logger: https://getpino.io
- Zod validation: https://zod.dev
- TanStack Start: https://tanstack.com/start
- Drizzle ORM: https://orm.drizzle.team
- Railway: https://railway.app
- BullMQ: https://bullmq.io
