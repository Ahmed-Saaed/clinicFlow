# 0002. Rationale: Core multi tenant data model

## Context

> ⚠️ Premise note: ClinicFlow touches regulated personal data under Egyptian Personal Data Protection Law No. 151 of 2020 (patient names, phone numbers, and messaging consent). Audit logging, strict clinic isolation, and privacy safe deletion tombstones are non negotiable in this schema, and qualified local legal review is still required before storing real patient data in production. Also note that authentication (Feature 5) has no spec yet; this schema defines `User` and `ClinicMembership` with standard UUID string keys and Better Auth compatible columns so Feature 5 attaches `Session`, `Account`, and `Verification` tables cleanly without rewriting existing foreign keys.

ClinicFlow is an administrative operations product for small private clinics in Egypt built under the Skateboard approach across four planned releases: appointment reminders and the desk screen (Release 1), public landing page and interactive sandbox demo (Release 2), material stock and supplier price tracking (Release 3), and insurance pre approval chasing (Release 4). Feature 1 already established Next.js 16, Neon PostgreSQL 17 (with Docker Postgres 17 locally), and Prisma 6 using Neon PgBouncer pooled connections (`DATABASE_URL`) plus a direct migration URL (`DIRECT_URL`).

The database schema is the hardest decision to redo once features and seed fixtures depend on it. Four forces govern this design: strict multi tenant isolation (`clinic_id` on every clinic owned row, derived only from verified server membership), zero clinical data anywhere in the database, rock solid idempotency for WhatsApp reminders, webhooks, CSV imports, alerts, and daily chase tasks, and financial and temporal correctness (integer EGP minor units, UTC timestamps rendered in `Africa/Cairo`, and E.164 phone numbers).

## Options considered

### Option 1: Cohesive baseline Prisma schema for Releases 1 to 4 with typed Prisma tenant extension and composite foreign keys

Define all 20 operational tables for Releases 1 through 4 in one baseline Prisma 6 migration, omit deferred modules (`Enquiry`, `PatientInteraction`, recall campaigns, billing), and enforce tenant isolation with both a Prisma `$extends` scoped client (`getTenantDb(ctx)`) and PostgreSQL composite foreign keys `(clinic_id, id)`. Add PostgreSQL `CHECK` constraints and partial unique indexes directly in migration SQL for idempotency and domain invariants.

**Pros**:
- Delivers the complete Feature 3 scope in one clean migration with consistent naming, composite foreign keys, and constraints across all four active releases.
- Works seamlessly with Neon PgBouncer transaction pooling without requiring every read query to open an explicit PostgreSQL transaction for `SET LOCAL` RLS variables.
- Physically prevents cross clinic foreign key links at the database engine level and guarantees idempotency even under concurrent retries.

**Cons**:
- Release 3 and Release 4 tables sit empty in PostgreSQL during Release 1 until those releases are built.
- Prisma `$extends` does not automatically intercept raw SQL (`$queryRaw`), so future reporting queries need explicit `clinic_id` clauses and cross tenant tests.

### Option 2: Release by release migrations (Release 1 tables only now, Release 3 and 4 tables later)

Create only the Release 1 tables (`Clinic`, `User`, `ClinicMembership`, `AuditLog`, `Patient`, `PatientConsent`, `PhoneTombstone`, `Doctor`, `Appointment`, `Reminder`, `MessageEvent`) in Feature 3, and defer material, supplier, price, notification, and insurer tables to later migrations.

**Pros**:
- Smaller initial migration with zero unused tables during Release 1.
- Defers locking down material and insurance column details until right before those releases start.

**Cons**:
- Leaves Feature 3's scope in `docs/scope/scope.md` only half fulfilled and forces two more schema design cycles later.
- Increases the risk of drifting conventions (for example, how `Notification` deduplication or `AuditLog` entity references work across releases).

### Option 3: PostgreSQL Row Level Security (RLS) as primary tenant isolation plus all deferred tables upfront

Define every table mentioned in `TECHNICAL_SPEC.md` and `PRD.md` (including deferred `Enquiry`, `PatientInteraction`, `FollowUpTask`, and recall campaigns) and enforce tenant isolation primarily via PostgreSQL RLS policies using `current_setting('app.clinic_id')` inside transactions.

**Pros**:
- Database level RLS protects even raw SQL queries when session variables are set correctly.
- Never needs another table migration if deferred modules are promoted later.

**Cons**:
- PgBouncer transaction pooling on Neon requires wrapping every single query in an explicit interactive transaction with `SET LOCAL`, adding latency, boilerplate, and connection hold time on serverless functions.
- Shipping tables for unvalidated deferred features violates Skateboard discipline and creates dead schema surface that will likely change before ever being used.

## Rationale

Option 1 best fits ClinicFlow's constraints: a small team shipping under the Skateboard approach on Vercel serverless functions and Neon PgBouncer. Defining the 20 core tables across Releases 1 through 4 in one baseline migration fulfills Feature 3 cleanly while respecting the Deferred boundary (no dead `Enquiry`, `PatientInteraction`, or billing tables).

Five specific design calls lock in long term reliability:

1. **Tenant isolation via Prisma `$extends` plus composite foreign keys** (runner up: PostgreSQL RLS). Under Neon's transaction pooling mode, `SET LOCAL` RLS forces every read into an interactive transaction. Pairing `getTenantDb(ctx)` with PostgreSQL composite foreign keys `(clinic_id, id)` gives ergonomic, fast queries for 99% of code while still making cross clinic relational links impossible at the database layer. RLS remains an additive option later if raw SQL usage grows.
2. **UUID string primary keys (`String @id @default(uuid())`)** (runner up: native `@db.Uuid` or `cuid()`). UUID strings are globally unique, URL safe, and map cleanly into Better Auth's Prisma adapter in Feature 5 with `advanced.database.generateId: "uuid"` and `user.fields: { name: "displayName" }`.
3. **Partial unique indexes and `onDelete: Restrict` in migration SQL** (runner up: application layer checks and Prisma default `SET NULL`). Scheduled reminders must be idempotent on `(clinic_id, appointment_id, template_name, template_version, send_date)`, yet manual resends must still be allowed once per hour. A partial unique index (`WHERE is_manual_resend = false`) enforces both rules cleanly in PostgreSQL. Explicit `onDelete: Restrict` on every composite FK also avoids a Prisma 6 PostgreSQL crash where default bare `ON DELETE SET NULL` tries to null the required `clinic_id` column.
4. **In place patient anonymization plus keyed `HMAC-SHA256` phone tombstones** (runner up: hard deleting patients or storing raw tombstoned phone numbers). Anonymizing referenced `Patient` rows (`phoneE164 = null`, `anonymizedAt = now`) preserves append only consent and appointment history while clearing raw phone PII, and storing a clinic scoped HMAC digest in `phone_tombstones` lets future CSV imports block deleted numbers under Egyptian Law 151 of 2020.
5. **Atomic SQL `Material.onHandQuantity` update plus append only `StockMovement`** (runner up: reading `onHandQuantity` in JavaScript before updating, or summing movements on every read). Using an atomic conditional `UPDATE ... RETURNING` inside `$transaction` prevents lost updates and negative stock race conditions under PostgreSQL `READ COMMITTED`, while the append only ledger and nightly drift check guarantee exactness. Conversely, `ApprovalRequest.hoursWaiting` is never stored and always computed at read time because wall clock time changes continuously.
