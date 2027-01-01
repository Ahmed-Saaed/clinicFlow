# Changelog

All notable changes to this project are documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- Added email and password staff authentication powered by Better Auth with PostgreSQL backed `Session`, `Account`, `Verification`, and `RateLimit` tables (see spec 0004).
- Added localized Arabic RTL and English LTR sign in (`/[locale]/sign-in`), workspace shell (`/[locale]/desk`), and clinic settings (`/[locale]/settings`) pages wired to live server session context (see spec 0004).
- Added clinic workspace APIs for active workspace context (`GET /api/workspace/context`), verified clinic switching (`POST /api/workspace/switch`), paginated staff management (`GET` and `POST /api/workspace/staff`, `PATCH /api/workspace/staff/[membershipId]`), and editable clinic settings (`PATCH /api/workspace/settings`) (see spec 0004).
- Added a concierge onboarding script (`scripts/provision-clinic.ts`) to provision a clinic workspace and its initial Owner account atomically, and seeded credential accounts for the demo Owner and Desk users in `prisma/seed.ts` (see spec 0004).
- Documented `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `BETTER_AUTH_TRUSTED_ORIGINS`, and `DEMO_USER_PASSWORD` in `.env.example` with lazy environment validation in `src/server/lib/env.ts` (see spec 0004).

### Security
- Disabled public self signup so clinic accounts can only be provisioned by an operator or created by an authenticated clinic Owner (see spec 0004).
- Enforced server side tenant isolation and role based permissions (`OWNER`, `OPERATOR`, `DESK` with explicit additive permission grants) via `withApiAuth` and `getTenantDb(ctx)`, deriving `clinicId` strictly from verified active `ClinicMembership` rows rather than client input (see spec 0004).
- Added PostgreSQL backed rate limiting on auth endpoints, CSRF and origin checks, generic sign in failure errors to prevent account enumeration, last active Owner and self deactivation guards, immediate session invalidation on staff deactivation, and redacted `AuditLog` entries for auth and workspace changes (see spec 0004).
