# 0004. Authentication and clinic workspace

**Date**: 2026-12-31
**Status**: In Progress

## Summary

ClinicFlow will authenticate clinic staff with Better Auth backed by PostgreSQL sessions in Neon, with public self signup disabled so every clinic is onboarded by concierge setup. Every protected page and API route will resolve the active clinic workspace and effective permissions on the server from the signed in user's active `ClinicMembership` row, never from client input, and pass that verified context into `getTenantDb(ctx)`. Clinic Owners will manage their clinic settings and staff roles from a bilingual Arabic RTL and English LTR workspace shell, while strict database backed rate limiting, CSRF checks, and audit logs protect clinic access from day one.

## Requirements

**User stories**:
- As a clinic owner, I want my staff to sign in with email and password into our private clinic workspace so that no outsider can self register or view our data.
- As a clinic owner, I want to add, edit, and deactivate clinic staff with Owner or Desk roles and optional permission grants so that receptionists can run daily appointments without seeing sensitive supplier prices or clinic settings.
- As a clinic receptionist, I want to sign in, work inside my clinic workspace in Arabic RTL or English LTR, and sign out safely on a shared front desk computer so that my session stays protected.
- As a platform operator or multi clinic owner, I want to switch between my active clinic workspaces cleanly while keeping every database query locked to one clinic at a time so that data never leaks across clinics.

**Acceptance criteria**:
- **AC-1**: Better Auth is configured with the Prisma PostgreSQL adapter, UUID ID generation, and `user.fields: { name: "displayName" }`, backed by a Prisma migration adding `Session` (with optional `activeClinicId`), `Account`, `Verification`, and `RateLimit` tables attached to `User.id`. Public self signup is disabled (`disableSignUp: true`), and `GET /api/auth/ok` returns HTTP `200`.
- **AC-2**: Staff can sign in with email and password via the localized sign in page (`/[locale]/sign-in`) and sign out cleanly; sessions are stored in PostgreSQL with `httpOnly`, `sameSite: "lax"`, and production `secure` cookies, CSRF protection stays enabled, and invalid email, wrong password, or `DISABLED` user accounts all return the same generic error without enumerating accounts.
- **AC-3**: Every protected server route and API Route Handler resolves `AuthContext` on the server from the verified PostgreSQL session, checks `User.status === "ACTIVE"` and an active `ClinicMembership` (`active = true`), and derives `clinicId` strictly from server side membership (never from request body, query params, or headers). Requests without a valid session return `401`, and requests from disabled users or users with zero active memberships are rejected with `401` or `403`.
- **AC-4**: Server side role and permission checks enforce least privilege: `OWNER` and `OPERATOR` receive all clinic permissions by default; `DESK` receives patient, appointment, reminder, notification read, and approval permissions by default and is refused (`403`) from `materials.price.*`, `clinic.settings.write`, `staff.manage`, and `audit.read` unless explicitly granted in `ClinicMembership.permissions`.
- **AC-5**: Cross clinic access is blocked end to end: switching workspaces (`POST /api/workspace/switch`) succeeds only for a `clinicId` where the signed in user has an active `ClinicMembership` (otherwise returning `403`), and all staff and workspace queries run through `getTenantDb(ctx)` so Clinic A staff can never read or mutate Clinic B records.
- **AC-6**: Clinic Owners (with `staff.manage` and `clinic.settings.write`) can list clinic staff (paginated), add or attach staff members, update roles or permissions, deactivate or reactivate staff (`active = false` or `true`), and update clinic settings. The server refuses to deactivate or demote the last active `OWNER` (`409`) or allow an owner to deactivate themselves (`409`), and deactivating a membership immediately revokes or clears that user's active sessions for the clinic.
- **AC-7**: Database backed rate limiting (`storage: "database"`) protects `/api/auth/sign-in/email` (5 requests per 60 seconds) and password change endpoints across serverless instances; every sign in, sign out, workspace switch, staff change, and clinic settings update writes an `AuditLog` entry with zero passwords, tokens, or raw PII in metadata or Pino logs.
- **AC-8**: Concierge onboarding works out of the box via a CLI provisioning script (`scripts/provision-clinic.ts`) for creating a real clinic plus initial Owner account atomically, and `prisma/seed.ts` seeds valid credential `Account` rows for the fictional demo Owner and Desk accounts so both Arabic RTL and English LTR sign in, workspace shell navigation, role gating, and sign out work locally and in tests.

## Decision

**Chosen option**: Option 1: Better Auth with PostgreSQL sessions, server side `AuthContext`, and additive role plus permission checks.

Integrate Better Auth directly into the existing Next.js 16 and Prisma 6 stack using PostgreSQL for sessions and rate limits, disable public self signup in favor of concierge provisioning and owner staff management, and resolve a verified `AuthContext` (extending `TenantContext`) on every server request to feed `getTenantDb(ctx)` (basis: Spec 0001, Spec 0002, `better-auth-best-practices` skill, `better-auth-security-best-practices` skill).

**Implementation skills**: `better-auth-best-practices` (`better-auth/skills`, `.agents/skills/better-auth-best-practices/`) · `better-auth-security-best-practices` (`better-auth/skills`, `.agents/skills/better-auth-security-best-practices/`) · `prisma-client-api` (`prisma/skills`, `.agents/skills/prisma-client-api/`) · `next-intl-app-router` (`liuchiawei/agent-skills`, `.agents/skills/next-intl-app-router/`) · `react-hook-form` (`pproenca/dot-skills`, `.agents/skills/react-hook-form/`) · `shadcn` (`shadcn-ui/ui`, `.agents/skills/shadcn/`) · `vitest` (`antfu/skills`, `.agents/skills/vitest/`)

## Feature design

**Data model sketch**:

Adds four Better Auth infrastructure models in one Prisma migration attached to the existing `User` and `Clinic` models from Spec 0002 (zero changes to tenant data models, zero clinical fields). All primary keys use `String @id @default(uuid())`, timestamps use `@db.Timestamptz(3)`, and table names use `snake_case` via `@@map`.

| Model (`@@map`) | Key fields (req unless `?`) | Constraints and relations |
|---|---|---|
| `Session` (`sessions`) | `id`, `expiresAt`, `token`, `ipAddress?`, `userAgent?`, `userId`, `activeClinicId?`, `createdAt`, `updatedAt` | `token` unique; FK `userId -> User.id` (`onDelete: Cascade`); optional FK `activeClinicId -> Clinic.id` (`onDelete: SetNull`); indexes `[userId]` and `[activeClinicId]`. |
| `Account` (`accounts`) | `id`, `accountId`, `providerId`, `userId`, `accessToken?`, `refreshToken?`, `idToken?`, `accessTokenExpiresAt?`, `refreshTokenExpiresAt?`, `scope?`, `password?`, `createdAt`, `updatedAt` | FK `userId -> User.id` (`onDelete: Cascade`); index `[userId]`; `@@unique([providerId, accountId])`. Stores Better Auth scrypt password hash for `providerId = "credential"`. |
| `Verification` (`verifications`) | `id`, `identifier`, `value`, `expiresAt`, `createdAt`, `updatedAt` | Index `[identifier]`. Standard Better Auth verification token table. |
| `RateLimit` (`rate_limits`) | `id`, `key`, `count` (`Int`), `lastRequest` (`BigInt`) | `key` unique. Used by Better Auth `rateLimit: { storage: "database" }` so rate limits survive Vercel serverless cold starts without Redis. |

Existing models updated with back relations only:
- `User`: add `sessions Session[]` and `accounts Account[]`.
- `Clinic`: add `activeSessions Session[]`.

**State transitions**:
- **User account status (`User.status`)**: `ACTIVE` -> `DISABLED` (blocks new sign ins via Better Auth `databaseHooks.session.create.before` and rejects any existing session immediately in `getOptionalAuthContext()`), `DISABLED` -> `ACTIVE`.
- **Clinic membership (`ClinicMembership.active`)**: `true` -> `false` (immediately revokes or clears `Session.activeClinicId` for that clinic; refuses if last active `OWNER` or self deactivation), `false` -> `true`.
- **Session lifecycle**: created on verified credential sign in -> refreshed every 24 hours within 7 day `expiresIn` window -> deleted on sign out, user disablement, or expiry.

**Canonical permission catalog (`src/server/auth/permissions.ts`)**:

All permissions use dot notation (aligning `TECHNICAL_SPEC.md` and replacing the temporary colon strings in `prisma/seed.ts`):
- Patients & appointments: `patients.read`, `patients.write`, `appointments.read`, `appointments.write`, `appointments.reminders.read`, `appointments.reminders.send`
- Materials & prices: `materials.read`, `materials.write`, `materials.price.read`, `materials.price.write`, `materials.alerts.manage`
- Notifications: `notifications.read`, `notifications.manage`
- Insurance approvals: `approvals.read`, `approvals.write`, `approvals.chase`, `insurers.manage`
- Workspace & governance: `clinic.settings.read`, `clinic.settings.write`, `staff.read`, `staff.manage`, `audit.read`

Role default matrix:
- `OWNER`: all permissions above.
- `OPERATOR`: all permissions above (scoped strictly to clinics where the operator has an active `ClinicMembership`).
- `DESK`: `patients.read`, `patients.write`, `appointments.read`, `appointments.write`, `appointments.reminders.read`, `appointments.reminders.send`, `notifications.read`, `approvals.read`, `approvals.write`, `approvals.chase`. Material price, alert rule, insurer management, clinic settings write, staff management, and audit read permissions are OFF by default and only active if explicitly granted in `ClinicMembership.permissions`.

**API surface**:

| Endpoint | Method | Key inputs | Key outputs | Auth | Key errors |
|---|---|---|---|---|---|
| `/api/auth/[...all]` | `GET`, `POST` | Better Auth standard payloads (email, password for `/sign-in/email`; `/sign-out`; `/get-session`; `/ok`) | Session user, cookies, or `{ status: "ok" }` | Public (sign in, ok) or session cookie (sign out, session) | `401` invalid credentials (generic), `403` CSRF or untrusted origin or signup disabled, `429` rate limit exceeded |
| `/api/workspace/context` | `GET` | none | `{ user, activeClinic, membership: { id, role, effectivePermissions }, availableClinics }` | Authenticated session + active membership | `401` unauthenticated or disabled user, `403` no active clinic membership |
| `/api/workspace/switch` | `POST` | `clinicId: uuid` (req) | Updated workspace context | Authenticated session | `401` unauthenticated, `403` no active membership in target clinic, `422` invalid UUID |
| `/api/workspace/staff` | `GET` | `limit?: number` (default 20, max 50), `cursor?: uuid` (opt), `includeInactive?: boolean` (opt) | `{ items: StaffMember[], nextCursor: string \| null }` | Authenticated + `staff.read` | `401`, `403` missing permission |
| `/api/workspace/staff` | `POST` | `email: string` (req), `displayName: string` (req), `role: "OWNER" \| "DESK"` (req; `"OPERATOR"` only if caller is `OPERATOR`), `permissions?: Permission[]` (opt), `initialPassword?: string` (opt, min 10 chars) | `{ membership, generatedPassword?: string }` (HTTP `201`; `generatedPassword` returned once only when a new user was created without `initialPassword`) | Authenticated + `staff.manage` | `401`, `403`, `409` user already has a membership in this clinic, `422` invalid email, role, or permission |
| `/api/workspace/staff/[membershipId]` | `PATCH` | `role?: ClinicRole` (opt), `permissions?: Permission[]` (opt), `active?: boolean` (opt) | `{ membership }` | Authenticated + `staff.manage` | `401`, `403`, `404` membership not in caller's clinic, `409` cannot deactivate self or remove last active `OWNER`, `422` invalid payload |
| `/api/workspace/settings` | `PATCH` | `name?: string`, `defaultLocale?: "AR" \| "EN"`, `reminderSendHour?: number` (0 to 23), `allowNegativeStock?: boolean`, `defaultLowStockThreshold?: number` (>= 0) | `{ clinic }` | Authenticated + `clinic.settings.write` | `401`, `403`, `422` invalid values |

Internal server auth API (`src/server/auth/`):
- `src/server/auth/auth.ts`: lazy `getAuth()` factory returning the Better Auth instance configured with `prismaAdapter(getSystemDb(), { provider: "postgresql" })`, `user.fields: { name: "displayName" }`, `advanced.database.generateId: "uuid"`, `emailAndPassword: { enabled: true, disableSignUp: true, minPasswordLength: 10, maxPasswordLength: 128 }`, database rate limiting, and audit/status `databaseHooks`.
- `src/server/auth/client.ts`: browser client (`createAuthClient()` from `better-auth/react`) for sign in and sign out forms.
- `src/server/auth/session.ts`: `getOptionalAuthContext(request?)`, `requireAuth(request?)`, `requirePermission(ctx, permission)`, `requireRole(ctx, roles)`, and `withApiAuth(options, handler)` wrapper returning the standard `{ error: { code, message, requestId } }` envelope.
- `src/server/auth/permissions.ts`: canonical `PERMISSIONS` array, `Permission` type, `ROLE_DEFAULT_PERMISSIONS`, `resolveEffectivePermissions(role, extraPermissions)`, and `hasPermission(ctx, permission)`.
- `src/server/services/workspace.service.ts`: domain service for workspace switching, paginated staff listing, staff creation/attachment, staff update/deactivation (with last owner guard and immediate session revocation), and clinic settings updates.

**Value sourcing**:

| Action | Value produced / displayed | Source |
|---|---|---|
| Every protected API and page load | `AuthContext.clinicId` and `role` | Verified PostgreSQL `Session` joined with `User` (`status = ACTIVE`) and `ClinicMembership` (`active = true`); uses `Session.activeClinicId` if valid for this user, otherwise auto resolves to the user's sole or earliest active membership and persists `activeClinicId` on the session |
| Permission check (`requirePermission`) | `effectivePermissions` set | Derived at read time as the union of `ROLE_DEFAULT_PERMISSIONS[membership.role]` and validated `ClinicMembership.permissions` from PostgreSQL |
| Better Auth user display name | `user.name` / `User.displayName` | Mapped via Better Auth `user.fields: { name: "displayName" }` to `users.display_name` (decided in Spec 0002) |
| Post sign in redirect | Destination URL | Optional `next` query param validated to be a safe relative path starting with `/` and not `//` (never an external URL); defaults to `/desk` routed through `src/i18n/navigation.ts` |
| Better Auth signing secret and base URL | `secret`, `baseURL`, `trustedOrigins` | Lazy Zod validated `getAuthEnv()` in `src/server/lib/env.ts` reading `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, and optional `BETTER_AUTH_TRUSTED_ORIGINS` |
| `POST /api/workspace/staff` for a new user | Initial password hash and one time password | Owner supplied `initialPassword` (min 10 chars) or server generated 16 character random password via `crypto.randomBytes`, hashed with Better Auth's built in scrypt hasher; never written to logs or audit metadata |
| Clinic shell header & navigation | `clinicName`, user display name, role badge, visible nav items | Loaded server side in `src/app/[locale]/(workspace)/layout.tsx` from `AuthContext`; nav items filtered by `effectivePermissions` for UX only while server routes enforce access |
| Rate limit client IP | Rate limit bucket key | `x-forwarded-for` (first hop) or `x-real-ip` via Better Auth `advanced.ipAddress.ipAddressHeaders` |
| Security audit trail | `AuditLog` rows | Written via `getTenantDb(ctx)` (for workspace/staff/settings actions) or `getSystemDb()` inside Better Auth `databaseHooks` (for `auth.sign_in` and `auth.sign_out` bound to the user's active clinic) |

**Key invariants**:
- No client supplied `clinicId`, `role`, or `userId` is ever trusted for authorization or tenant scoping; `clinicId` always comes from a verified active `ClinicMembership` in PostgreSQL.
- `User.status === "DISABLED"` or `ClinicMembership.active === false` takes effect immediately on the next request because session cookie caching (`cookieCache`) is disabled and `getOptionalAuthContext()` always checks live database rows.
- Every clinic always retains at least one `active = true` `OWNER` membership; any update attempting to deactivate or demote the last active `OWNER` (or self deactivate) fails atomically inside a transaction with HTTP `409`.
- Public self signup is permanently disabled at the Better Auth layer (`disableSignUp: true`); new accounts can only be created via the operator CLI script (`scripts/provision-clinic.ts`) or an authenticated clinic Owner (`POST /api/workspace/staff`).
- `src/proxy.ts` continues to bypass `/api/*` so Better Auth routes (`/api/auth/*`) and workspace APIs never receive locale redirects.
- Passwords, session tokens, and raw personal contact details never appear in Pino logs, `AuditLog.metadata`, or API error envelopes.

**Security model**:
- **Compliance scope**: Egyptian Personal Data Protection Law No. 151 of 2020 applies to staff identity records (`User.email`, `User.displayName`) and access to patient data behind authenticated clinic sessions; qualified local legal review remains required before live clinic onboarding (per Spec 0001 and Spec 0002).
- **Authentication & cookies**: Email and password hashed with Better Auth's scrypt implementation; PostgreSQL backed sessions (7 day expiry, 24 hour sliding refresh, 1 hour `freshAge`); cookies set with `httpOnly: true`, `sameSite: "lax"`, `cookiePrefix: "clinicflow"`, and `secure: true` in production (`useSecureCookies: getNodeEnv() === "production"`).
- **CSRF & origin protection**: Better Auth CSRF check and origin validation remain enabled (`disableCSRFCheck: false`, `disableOriginCheck: false`), trusting `BETTER_AUTH_URL` plus any comma separated origins in `BETTER_AUTH_TRUSTED_ORIGINS`.
- **Rate limiting**: Database backed Better Auth rate limiting (`storage: "database"`) enforces 5 attempts per 60 seconds on `/sign-in/email`, 3 attempts per 60 seconds on `/change-password`, and 60 requests per 60 seconds default across auth endpoints.
- **Account enumeration defense**: Sign in failures (unknown email, bad password, disabled user, or zero active memberships) return one uniform error code and localized message.
- **Authorization & tenant isolation**: Every workspace API route uses `withApiAuth` with explicit permission requirements and calls `getTenantDb(ctx)` so both application logic and PostgreSQL composite FKs enforce clinic isolation. Every workspace UI route enforces auth in `(workspace)/layout.tsx` and permission checks in Owner pages (never relying on hidden sidebar links alone).
- **Audit logging**: `auth.sign_in`, `auth.sign_out`, `workspace.switched`, `staff.created`, `staff.updated`, `staff.deactivated`, `staff.reactivated`, and `clinic.settings_updated` are recorded in `AuditLog` with redacted metadata only.

**Configuration required**:
- `BETTER_AUTH_SECRET`: minimum 32 character high entropy secret used by Better Auth to sign cookies and tokens (generate with `openssl rand -base64 32`; validated lazily in `src/server/lib/env.ts` and documented in `.env.example`).
- `BETTER_AUTH_URL`: canonical base URL of the app (for example `http://localhost:3000` locally, production HTTPS origin on Vercel; validated lazily in `src/server/lib/env.ts`).
- `BETTER_AUTH_TRUSTED_ORIGINS` (optional): comma separated list of extra trusted origins (for example Vercel preview URLs) when needed alongside `BETTER_AUTH_URL`.
- `DEMO_USER_PASSWORD` (optional, dev/test only, defaults to a documented local fixture password in `prisma/seed.ts`): password seeded into `Account` rows for the fictional demo Owner and Desk accounts; blocked in production by `assertSeedAllowed()`.

**Critical test scenarios**:
- Happy path: signing in as the seeded demo Owner or Desk user sets an `httpOnly` session cookie, loads `GET /api/workspace/context` with the active clinic and role permissions, renders the Arabic RTL and English LTR workspace shell, and signing out clears the session so subsequent requests return `401`, verifies **AC-1**, **AC-2**, **AC-3**, **AC-8**.
- Account enumeration & disabled user: attempting to sign in with an unknown email, wrong password, or `User.status = DISABLED` returns the same generic error; disabling an already signed in user or deactivating their `ClinicMembership` immediately causes their next API call to fail with `401` or `403`, verifies **AC-2**, **AC-3**, **AC-6**.
- Cross tenant & role enforcement: a Clinic A user calling `POST /api/workspace/switch` with Clinic B's `clinicId` or calling `PATCH /api/workspace/staff/[clinicBMembershipId]` receives `403` or `404` with zero Clinic B data exposed; a `DESK` user calling `POST /api/workspace/staff`, `PATCH /api/workspace/settings`, or any `materials.price.read` protected handler receives `403`, verifies **AC-4**, **AC-5**.
- Staff governance & last owner guard: an `OWNER` creates a new `DESK` staff member (receiving a one time password), grants an extra permission, and deactivates them (revoking their clinic session); attempting to deactivate the last active `OWNER` or themselves fails with `409`, verifies **AC-6**.
- Security hardening & audit: `POST /api/auth/sign-up/email` is rejected because `disableSignUp: true`; sending 6 rapid sign in attempts from the same IP triggers HTTP `429` backed by the `rate_limits` table; sign in, workspace switch, staff mutations, and settings changes each create an `AuditLog` row with zero secrets or passwords in metadata, verifies **AC-1**, **AC-7**.
- Concierge onboarding CLI: running `scripts/provision-clinic.ts` creates a clinic, an `OWNER` user, a hashed credential `Account`, a `ClinicMembership`, and an `AuditLog` row atomically, and the newly provisioned owner can sign in immediately, verifies **AC-8**.

## Build plan

Ordered under **Skateboard**: stand up the Better Auth database tables and server auth configuration first, wire the server side `AuthContext` and permission guards next so every future Release 1 route has its security foundation ready, then build the workspace APIs, bilingual sign in and settings UI, concierge provisioning script, and integration tests.

1. Install `better-auth`, add `Session`, `Account`, `Verification`, and `RateLimit` models to `prisma/schema.prisma` (with relations on `User` and `Clinic`), and generate plus apply the Prisma migration (`prisma migrate dev`), satisfies **AC-1**.
2. Extend `src/server/lib/env.ts` and `.env.example` with lazy Zod validation for `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, and `BETTER_AUTH_TRUSTED_ORIGINS`, add typed `UnauthorizedError`, `ForbiddenError`, `NotFoundError`, and `ConflictError` classes to `src/server/lib/errors.ts`, and configure `src/server/auth/auth.ts` plus `src/app/api/auth/[...all]/route.ts` with `disableSignUp: true`, database rate limiting, secure cookies, and status plus audit hooks, satisfies **AC-1**, **AC-2**, **AC-7**.
3. Implement `src/server/auth/permissions.ts` (canonical permission catalog and role default matrix) and `src/server/auth/session.ts` (`AuthContext` extending `TenantContext`, `getOptionalAuthContext`, `requireAuth`, `requirePermission`, `requireRole`, and `withApiAuth`), satisfies **AC-3**, **AC-4**.
4. Implement `src/server/services/workspace.service.ts` and the workspace Route Handlers (`GET /api/workspace/context`, `POST /api/workspace/switch`, `GET/POST /api/workspace/staff`, `PATCH /api/workspace/staff/[membershipId]`, and `PATCH /api/workspace/settings`) with pagination, `getTenantDb(ctx)` isolation, last active owner protection, immediate session revocation on deactivation, and `AuditLog` recording, satisfies **AC-4**, **AC-5**, **AC-6**, **AC-7**.
5. Build the bilingual UI under `src/app/[locale]/`: sign in page (`(auth)/sign-in/page.tsx`) with `react-hook-form` and Zod, authenticated workspace layout (`(workspace)/layout.tsx`) wiring `ClinicShell` with role filtered navigation, user menu, clinic switcher, and sign out, placeholder `/desk` landing page, and Owner `/settings` plus staff management screen, with full `messages/ar.json` and `messages/en.json` key parity, satisfies **AC-2**, **AC-4**, **AC-6**, **AC-8**.
6. Update `prisma/seed.ts` to use the canonical dot notation permissions and seed credential `Account` rows for the demo Owner and Desk users, add `scripts/provision-clinic.ts` (`pnpm clinic:provision`) for concierge clinic onboarding, and write Vitest unit plus PostgreSQL integration tests covering sign in, disabled users, role and permission gating, cross clinic isolation, last owner protection, rate limiting, and audit logs, satisfies **AC-1**, **AC-2**, **AC-3**, **AC-4**, **AC-5**, **AC-6**, **AC-7**, **AC-8**.

## Consequences

**Positive**:
- Zero per user SaaS auth fees and full ownership of user, session, and membership data inside the same Neon PostgreSQL database as clinic operations.
- Disabling cookie session caching and checking `User.status` plus `ClinicMembership.active` on every request guarantees instant revocation when a receptionist leaves a clinic.
- Database backed rate limiting protects login endpoints on Vercel serverless functions without adding Redis or another managed service.
- `AuthContext` extending `TenantContext` plugs directly into `getTenantDb(ctx)` from Spec 0002, making tenant isolation automatic for Features 6 through 12.

**Negative / tradeoffs**:
- Every authenticated request performs one indexed PostgreSQL session and membership lookup (no 5 minute cookie cache), adding a small database round trip per request in exchange for immediate revocation safety.
- Database backed rate limiting adds light write traffic to `rate_limits` on auth endpoints; if login traffic ever scales high, Better Auth can switch `rateLimit.storage` to Redis without changing application code.
- Concierge onboarding and owner created staff rely on one time initial passwords (no transactional email provider yet); password reset emails and self serve email invitations will arrive when an email provider is added later.
- Updating `prisma/seed.ts` permissions from colon notation (`prices:read`) to dot notation (`materials.price.read`) requires updating the matching assertion in `src/server/db/__tests__/data-model.integration.test.ts` if any test checks raw permission strings.

**Neutral**:
- `User.email` is globally unique, so one person (such as a clinic owner running two branches or a platform operator) uses a single login and switches between active `ClinicMembership` workspaces via `Session.activeClinicId`.
- Better Auth's `organization` plugin is intentionally not used because Spec 0002 already models `Clinic` and `ClinicMembership` with composite foreign keys across all 18 operational tables.

## Follow-up

- [ ] Capture `better-auth-best-practices` and `better-auth-security-best-practices` area conventions in `src/server/auth/AGENTS.md` (with a one line pointer in root `AGENTS.md`) during `/sync` after Feature 5 ships.
- [ ] Add a `postgres:17-alpine` service container in `.github/workflows/ci.yml` so auth and tenant isolation integration tests run on every pull request.
- [ ] When self serve password reset or email invitations are needed (after early concierge pilots), add a transactional email provider and wire Better Auth `emailAndPassword.sendResetPassword` in a follow up spec.
- [ ] In Feature 9 (Public landing page & interactive sandbox demo), build one click demo sign in on top of the seeded `isDemo = true` clinic accounts while keeping `disableSignUp: true` for real clinics.

## Rationale

Reasoning, options considered, and references: see [rationale.md](rationale.md).
