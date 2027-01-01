# 0004. Authentication and clinic workspace (Rationale)

This file records the problem context, options weighed, reasoning, and references behind [index.md](index.md).

## Context

ClinicFlow is moving from foundations (stack, tooling, core data model, and bilingual UI shell) into Release 1, the smallest complete product a real Egyptian private clinic can pilot. Spec 0002 already created `Clinic`, `User`, `ClinicMembership`, and `AuditLog`, plus the strict `getTenantDb(ctx)` Prisma wrapper that requires a verified server side `TenantContext`. Without authentication and server side workspace resolution, no real clinic can sign in, isolate its records, or control which staff members can view sensitive supplier prices or change clinic settings.

Several concrete constraints shape this decision:
- **Zero self serve signup (concierge onboarding)**: early clinics are onboarded manually by the ClinicFlow operator. Public registration must be closed so strangers cannot create clinics or probe accounts.
- **High security risk (GA tier)**: staff accounts protect patient contact details under Egyptian Personal Data Protection Law No. 151 of 2020. Shared reception computers at clinics mean sessions must use secure `httpOnly` cookies, and deactivating a departing receptionist must revoke access immediately rather than waiting for a cached token to expire.
- **Existing schema and stack**: ClinicFlow already runs Next.js 16, Prisma 6, and Neon PostgreSQL 17 with composite foreign keys referencing `ClinicMembership(clinic_id, user_id)` across 18 tables, and no Redis instance in the stack.
- **Bilingual RTL and LTR UX**: sign in, workspace switching, and staff management screens must match `design.md` and work seamlessly under `next-intl` (`/ar` and `/en`) while `src/proxy.ts` keeps `/api/*` free of locale redirects.

## Options considered

### Option 1: Better Auth with PostgreSQL sessions, server side `AuthContext`, and additive role plus permission checks

Use Better Auth (`better-auth`) with the Prisma PostgreSQL adapter mapped onto the existing `User` table (`user.fields: { name: "displayName" }`), storing `Session` (with `activeClinicId`), `Account`, `Verification`, and `RateLimit` in Neon PostgreSQL. Disable public self signup (`disableSignUp: true`), disable cookie session caching so disabled users and deactivated memberships are blocked immediately, and resolve `AuthContext` on the server from `ClinicMembership` to feed `getTenantDb(ctx)` (basis: Spec 0001, Spec 0002, `better-auth-best-practices` skill, `better-auth-security-best-practices` skill).

**Pros**:
- Fits directly onto the existing `User`, `Clinic`, and `ClinicMembership` tables and composite foreign keys without duplicating tenant tables or paying per user SaaS fees.
- Provides battle tested scrypt password hashing, CSRF protection, origin validation, account enumeration defense, and database backed rate limiting out of the box with zero Redis infrastructure.
- Immediate revocation on user disablement or membership deactivation because every request checks live PostgreSQL session and membership rows.

**Cons**:
- Adds one indexed PostgreSQL lookup per authenticated request (no stateless cookie cache) and light write load on `rate_limits` during sign in bursts.
- Concierge onboarding and staff creation rely on one time initial passwords until a transactional email provider is added later.

### Option 2: Better Auth with its built in `organization` plugin

Install Better Auth and enable its `organization` plugin to manage clinics (`organization`), memberships (`member`), and role permissions natively through Better Auth endpoints.

**Pros**:
- Ships built in organization switching and invitation endpoints with less custom route handler code.
- Handles organization level role definitions inside Better Auth's plugin config.

**Cons**:
- Conflicts directly with Spec 0002's existing `Clinic` and `ClinicMembership` schema, which already carries clinic operational settings (`reminderSendHour`, `allowNegativeStock`, `whatsappPhoneNumberId`, `isDemo`) and serves as the composite foreign key target (`clinic_id, user_id`) for all 18 operational tables.
- Introduces a second set of organization tables or fragile field remapping across Better Auth's plugin migrations, increasing coupling for little gain.

### Option 3: Managed third party auth provider (Clerk or Auth0)

Outsource authentication, hosted sign in pages, and organization memberships to a managed identity vendor and sync users into ClinicFlow's PostgreSQL database via webhooks.

**Pros**:
- Fast initial setup with hosted password reset, MFA, and prebuilt user management dashboards.
- Offloads credential storage and brute force protection to a dedicated vendor.

**Cons**:
- Breaks Spec 0001's stack decision, adds external vendor dependency and per active user pricing, and introduces webhook sync lag between vendor user state and local `ClinicMembership` rows.
- Hosted auth widgets have limited control over Clinical Calm Teal Arabic RTL styling and add another third party processor to review under Egyptian Law 151 of 2020.

## Rationale

Option 1 is the clear fit because it honors Spec 0001 and Spec 0002 without introducing duplicate tenant tables, Redis, or external auth vendors (basis: Spec 0001, Spec 0002, proven auth library practice). Mapping Better Auth onto the existing `User` model while keeping `Clinic` and `ClinicMembership` as the single source of truth for tenancy preserves every composite foreign key and lets `AuthContext` feed `getTenantDb(ctx)` directly.

Disabling `cookieCache` and using PostgreSQL backed `rateLimit.storage: "database"` directly addresses the operational reality of small clinics on Vercel serverless hosting: shared reception desks require instant revocation when a staff member is deactivated, and serverless functions cannot rely on in memory rate limit counters (basis: `better-auth-security-best-practices` skill, OWASP session management guidance). Option 2 would fight the already migrated relational schema, and Option 3 would add vendor cost, sync complexity, and legal scope without solving any problem Better Auth does not already cover.

## References

**Project sources**:
- `docs/specs/0001-stack-and-architecture/index.md` (Better Auth selection, Vercel `fra1` + Neon EU constraints, standard API error envelope, `/api/*` proxy bypass)
- `docs/specs/0002-core-data-model/index.md` and `prisma/schema.prisma` (`Clinic`, `User`, `ClinicMembership`, `AuditLog`, `getTenantDb(ctx)`, `user.fields: { name: "displayName" }`, `generateId: "uuid"`)
- `TECHNICAL_SPEC.md` (Section 5 permissions matrix, Section 8 security and Egyptian Law 151 of 2020 notes)
- `AGENTS.md` (Clean Architecture boundaries, lazy Zod env validation, Pino PII redaction, bilingual RTL/LTR rules)
- `.agents/skills/better-auth-best-practices/SKILL.md` (Prisma adapter model naming, `user.fields`, `advanced.database.generateId`, hooks)
- `.agents/skills/better-auth-security-best-practices/SKILL.md` (database rate limiting, CSRF, trusted origins, secure cookies, account enumeration prevention, audit hooks)

**Practices & standards**:
- OWASP session management and least privilege access control
- Server side tenant derivation (never trusting client supplied tenant or role fields)
- Immediate session revocation on account disablement or role removal
