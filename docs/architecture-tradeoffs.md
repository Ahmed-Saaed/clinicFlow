# ClinicFlow Architecture Decisions & Tradeoffs

A single study guide summarizing every major architectural decision made in ClinicFlow (`0001` through `0008`), what alternatives were rejected, the real tradeoffs we accepted, and when each decision should be revisited.

For the full build contracts and deep reasoning, open the linked `index.md` and `rationale.md` files under `docs/specs/`.

---

## How to Study This Document

1. **Scan the table below** to see the full map of decisions across the stack, database, UI, auth, messaging, live dashboard, sandbox demo, and stock ledger.
2. **Read each section's "Rejected alternatives" and "Tradeoffs accepted"** — these are the exact engineering conversations that come up in code reviews and system design interviews.
3. **Dive deeper** into any spec's `rationale.md` for full context and `index.md` for exact APIs, invariants, and acceptance criteria (`AC-1`..`AC-N`).

## Decision Index

| # | Decision | Core Choice | Primary Tradeoff | Full Spec |
|---|---|---|---|---|
| 0001 | Stack & architecture | Next.js 16 monolith + Neon Postgres + Prisma 6 + Inngest + Better Auth on Vercel | Serverless cold starts and pooled DB limits vs zero second server / Redis ops | [index](specs/0001-stack-and-architecture/index.md) · [rationale](specs/0001-stack-and-architecture/rationale.md) |
| 0002 | Core data model | Single 20-table baseline + Prisma `$extends` (`getTenantDb`) + composite FKs | Raw SQL bypasses `$extends` (needs explicit `clinic_id`); avoids PgBouncer `SET LOCAL` RLS tx overhead | [index](specs/0002-core-data-model/index.md) · [rationale](specs/0002-core-data-model/rationale.md) |
| 0003 | Design system & UI foundation | `next-intl` `/ar` & `/en` + Radix `shadcn/ui` + logical CSS + Western digits | Upfront component setup; light mode only during Skateboard phase | [index](specs/0003-design-system-and-ui-foundation/index.md) · [rationale](specs/0003-design-system-and-ui-foundation/rationale.md) |
| 0004 | Auth & clinic workspace | Better Auth in Postgres, no cookie cache, DB-backed rate limits, concierge onboarding | 1 indexed DB lookup per auth request vs instant staff revocation on shared clinic PCs | [index](specs/0004-authentication-and-clinic-workspace/index.md) · [rationale](specs/0004-authentication-and-clinic-workspace/rationale.md) |
| 0005 | WhatsApp reminders & webhooks | Hourly Cairo Inngest fan-out (opaque IDs only) + thin `fetch` Meta adapter + sync webhook tx | Webhook latency tied to Postgres tx time vs zero PII in external queues & 5s SLA | [index](specs/0005-whatsapp-reminders-and-webhook-loop/index.md) · [rationale](specs/0005-whatsapp-reminders-and-webhook-loop/rationale.md) |
| 0006 | Desk screen & measurement | Single visibility-aware 5s poll + read-time cohort reconciliation + 10k-row Excel-safe CSV | Periodic polling requests on active tabs + 10k export cap vs zero WebSocket/Redis infra | [index](specs/0006-desk-screen-and-reminder-measurement/index.md) · [rationale](specs/0006-desk-screen-and-reminder-measurement/rationale.md) |
| 0007 | Landing page & sandbox demo | Real Better Auth session on shared `isDemo = true` clinic + relative Cairo resets + forced Mock WhatsApp | Concurrent visitors share one fictional clinic until reset vs zero duplicated UI or row explosion | [index](specs/0007-public-landing-page-and-interactive-sandbox-demo/index.md) · [rationale](specs/0007-public-landing-page-and-interactive-sandbox-demo/rationale.md) |
| 0008 | Materials, suppliers & stock ledger | `SELECT ... FOR UPDATE` atomic projection + threshold crossing state machine + Cairo Inngest crons | Serializes concurrent writes on the same material; server-only timestamps (no backdating) | [index](specs/0008-materials-suppliers-and-stock-ledger/index.md) · [rationale](specs/0008-materials-suppliers-and-stock-ledger/rationale.md) |

---

## 0001. Stack & Architecture

- **Decision**: Modular Next.js 16 monolith (App Router + thin Route Handlers + `src/server/services/`) on Vercel (`fra1`), backed by Neon PostgreSQL 17, Prisma 6, Better Auth, and Inngest.
- **Rejected alternatives**:
  - *Next.js + NestJS + BullMQ + Redis on Railway*: triples deployment, local setup, and baseline hosting cost before the first clinic pilot.
  - *TanStack Start + Drizzle on Cloudflare Workers*: smaller ecosystem for bilingual RTL SaaS and Node-specific libraries (Pino, Prisma, webhook crypto).
- **Tradeoffs accepted**:
  - Serverless cold starts, execution duration limits, and Neon PgBouncer pooling constraints.
  - Prisma adds a generation step and is less ergonomic than raw SQL for complex reports.
- **When to revisit**: Sustained high traffic or long-running stateful workloads outgrow serverless limits — extract `src/server/services/` into a container without rewriting domain logic.

## 0002. Core Data Model

- **Decision**: All 20 operational tables for Releases 1–4 in one baseline Prisma migration, tenant isolation via `getTenantDb(ctx)` (`$extends`) + PostgreSQL composite foreign keys `(clinic_id, id)` with `ON DELETE RESTRICT`, custom SQL `CHECK` constraints, partial unique indexes, and HMAC-SHA256 phone tombstones.
- **Rejected alternatives**:
  - *Release-by-release migrations*: risks drifting conventions across `AuditLog`, `Notification`, and composite FKs.
  - *PostgreSQL RLS (`SET LOCAL`) as primary isolation*: under Neon PgBouncer transaction pooling, forces every single read query into an explicit interactive transaction, adding latency and connection hold time.
- **Tradeoffs accepted**:
  - Release 3 and 4 tables sit empty during Release 1.
  - Raw SQL (`$queryRaw`) bypasses Prisma `$extends` and requires explicit `clinic_id` filters plus cross-tenant tests.
- **When to revisit**: If raw SQL reporting grows heavily, layer PostgreSQL RLS on top of `getTenantDb(ctx)` as defense-in-depth.

## 0003. Design System & Bilingual UI Foundation

- **Decision**: Clinical Calm Teal tokens in `design.md`, always-prefixed `/ar` and `/en` routes via `next-intl` (with `src/proxy.ts` bypassing `/api/*`), Radix `shadcn/ui` starter kit, logical CSS only (`ms-*`, `me-*`, `start`, `end`), `IBM Plex Sans Arabic` + `IBM Plex Sans`, Western digits (`0`–`9`), and `<BidiIsolate>` for phones/times/amounts.
- **Rejected alternatives**:
  - *Minimal tokens only*: mixes shell/RTL debugging into auth and appointment features later.
  - *Base UI + Eastern Arabic numerals + dark mode day one*: doubles visual QA matrix (RTL/LTR × light/dark) and adds scanning friction for Egyptian clinic staff who read Western digits on phones and invoices.
- **Tradeoffs accepted**:
  - Larger upfront UI foundation (~18 primitive files) before the first business screen.
  - Light mode only during the Skateboard phase (`.dark` token hooks reserved for later).
- **When to revisit**: Add dark mode toggle once Release 1–3 core workflows are stable and pilot clinics request it.

## 0004. Authentication & Clinic Workspace

- **Decision**: Self-hosted Better Auth mapped onto existing `User` / `ClinicMembership` tables, `disableSignUp: true` (concierge onboarding), `cookieCache` disabled, database-backed rate limiting (`rate_limits`), and server-derived `AuthContext` with additive role + permission checks.
- **Rejected alternatives**:
  - *Better Auth `organization` plugin*: conflicts with existing `Clinic` / `ClinicMembership` composite FKs across 18 operational tables.
  - *Managed auth (Clerk / Auth0)*: adds per-user fees, webhook sync lag with local memberships, and another third-party processor under Egyptian Law 151 of 2020.
- **Tradeoffs accepted**:
  - One indexed PostgreSQL lookup per authenticated request (no stateless cookie cache) so deactivated receptionists on shared clinic PCs are locked out immediately.
  - Concierge onboarding uses one-time initial passwords until transactional email is added.
- **When to revisit**: Add self-serve signup and transactional email password reset once 3+ clinics pay via concierge invoicing.

## 0005. WhatsApp Reminders & Webhook Loop

- **Decision**: Hourly `Africa/Cairo` Inngest cron dispatching opaque UUIDs only (zero PII in Inngest) to a bounded-retry send worker using a thin typed `fetch` `WhatsAppProvider` (Meta Cloud API + offline Mock adapter), plus synchronous transactional webhook processing in `POST /api/webhooks/whatsapp`.
- **Rejected alternatives**:
  - *Fixed 18:00 Vercel Cron + inline sending + third-party WhatsApp SDK*: ignores per-clinic `reminderSendHour`, risks timeouts, lacks per-reminder retry isolation, and adds SDK maintenance for one HTTP endpoint.
  - *Async webhook ingestion via Inngest*: would either leak patient phones/free-text replies into a third-party queue or still require writing to Postgres first anyway.
- **Tradeoffs accepted**:
  - Webhook HTTP `200` latency depends directly on Neon Postgres transaction time (if Neon is briefly down, `500` relies on Meta's built-in retry).
  - Single global `WHATSAPP_ACCESS_TOKEN` assumes a shared System User token across early pilot clinics.
- **When to revisit**: Add encrypted per-clinic Meta credentials when onboarding clinics that require isolated Meta Business apps.

## 0006. Desk Screen & Reminder Measurement

- **Decision**: Single visibility-aware 5-second poll on `GET /api/desk` (embedding top 25 open needs-attention items, pausing when tab is hidden), read-time cohort partitioning for Measurement (`sent === confirmed + cancelled + noReply`), and owner/auditor-gated Excel-safe CSV export (UTF-8 BOM, CRLF, formula-injection neutralization, 10,000-row cap).
- **Rejected alternatives**:
  - *SSE push stream from Vercel Route Handlers*: poor fit for serverless timeouts and requires Redis pub/sub because Postgres `LISTEN/NOTIFY` does not work over Neon PgBouncer transaction pooling.
  - *Managed WebSockets (Pusher/Ably) + stored rollup tables*: adds a paid vendor on the critical webhook path and risks rollup drift on late webhooks/retries.
- **Tradeoffs accepted**:
  - Periodic 5-second HTTP polls while a Desk tab is open and visible, even during quiet periods.
  - Synchronous CSV export capped at 10,000 rows to stay safely within serverless memory and timeout limits.
- **When to revisit**: Move CSV export to an async Inngest job + object storage if clinics need multi-year exports exceeding 10,000 rows.

## 0007. Public Landing Page & Interactive Sandbox Demo

- **Decision**: Database-free Server Component landing/privacy/terms pages paired with one-click `POST /api/demo/enter` minting a real Better Auth session on the seeded `isDemo = true` clinic, with an Owner/Desk role switcher, unconditional `MockWhatsAppAdapter` enforcement on demo clinics, relative Cairo seeding, nightly `02:00` Cairo resets, and stale-day auto-reset.
- **Rejected alternatives**:
  - *Static client-side mock sandbox*: duplicates every workspace UI component and cannot prove real RBAC, CSV import, or Postgres isolation.
  - *Ephemeral per-visitor cloned Postgres clinics*: risks bot-driven row amplification on Neon and adds complex garbage collection.
- **Tradeoffs accepted**:
  - Concurrent sandbox visitors share the same fictional clinic state until a manual or nightly reset runs.
  - Requires explicit server guardrails blocking password/membership edits on canonical demo users.
- **When to revisit**: Only if heavy concurrent demo traffic causes visitors to noticeably overwrite each other's edits.

## 0008. Materials, Suppliers & Stock Ledger

- **Decision**: Append-only `StockMovement` ledger where every write acquires `SELECT ... FOR UPDATE` on `Material` inside a single PostgreSQL transaction to update `Material.onHandQuantity`, enforce `Clinic.allowNegativeStock`, and evaluate threshold crossings for deduplicated `LOW_STOCK` alerts, backed by two daily Cairo Inngest jobs (nightly `03:00` drift check, daily `08:00` below-threshold digest + one-time 7-day escalation).
- **Rejected alternatives**:
  - *Pure read-time `SUM(quantity_delta)` without updating `onHandQuantity`*: still needs row locks for negative stock checks, leaves `Material.onHandQuantity` stale, and adds `GROUP BY` overhead to every catalogue read.
  - *PostgreSQL `AFTER INSERT` triggers*: splits recipient permission resolution, audit logging, and domain rules across raw SQL triggers and TypeScript services.
- **Tradeoffs accepted**:
  - Row-level locking serializes concurrent stock movements on the exact same material (negligible for small clinics, would contend on high-frequency warehouse barcode scans).
  - Server-assigned `occurredAt = nowUtc()` prevents backdating movements directly (late entries note context in `reason`).
- **When to revisit**: If ClinicFlow ever expands to high-throughput multi-warehouse inventory, consider optimistic concurrency or async ledger projection workers.
