# Verify: Authentication and clinic workspace · spec 0004 · updated 2026-12-31

_Steps derived from spec 0004 acceptance criteria and value sourcing table. `/check verify` runs these; `/test` locks the durable ones._

## UI / manual

- [x] Visit `/ar/sign-in` and `/en/sign-in` -> confirm Arabic RTL and English LTR layouts mirror cleanly, email input keeps LTR caret alignment, and public sign up is absent -> AC-1, AC-2
- [x] Sign in at `/ar/sign-in?next=/settings` as seeded Owner (`owner.demo@clinicflow.example`) -> confirm `clinicflow.session_token` cookie is `httpOnly` with `SameSite=Lax`, redirect lands on `/ar/settings`, and ClinicShell displays `User.displayName`, role badge, and active clinic name -> AC-2, AC-3, AC-8
- [x] Visit `/en/sign-in?next=https://evil.example` and sign in -> confirm external redirect is ignored and you land safely on `/en/desk` -> AC-2
- [x] Sign in with an unknown email, a wrong password, and a `User.status = DISABLED` account -> confirm all three show the same generic invalid credentials alert without revealing whether the account exists -> AC-2
- [x] Sign in as seeded Desk (`desk.demo@clinicflow.example`) -> confirm the sidebar hides Clinic Settings, visiting `/ar/settings` or `/en/settings` directly shows the Access Restricted screen with zero settings or staff rows exposed -> AC-4, AC-8
- [x] As Owner on `/en/settings`, update clinic settings (`reminderSendHour`, `defaultLocale`, `allowNegativeStock`) -> confirm toast confirms save, values persist on refresh, and a `clinic.settings_updated` audit log row is created -> AC-6, AC-7
- [x] As Owner on `/en/settings`, add a new Desk staff member leaving initial password blank -> confirm a 16 character one time password appears once in the dialog with a copy button, never appears in logs or audit metadata, and lets the new staff member sign in -> AC-6, AC-7
- [x] As Owner on `/en/settings`, edit the new Desk member to grant `materials.price.read`, then deactivate them -> confirm their existing session is immediately rejected on the next request (`401` or `403`), and confirm the Deactivate button is disabled on your own row -> AC-4, AC-6
- [x] Sign out from the account menu in the top bar -> confirm redirect to `/[locale]/sign-in` and subsequent `GET /api/workspace/context` returns `401` -> AC-2, AC-3

## Commands

- [x] `pnpm prisma migrate status` -> confirms `20261231170724_add_better_auth_tables` is applied (`sessions`, `accounts`, `verifications`, `rate_limits` live) -> AC-1
- [x] `GET /api/auth/ok` -> returns HTTP `200` -> AC-1
- [x] `POST /api/auth/sign-up/email` -> rejected because `disableSignUp: true` -> AC-1
- [x] `GET /api/workspace/context` without a session cookie -> returns HTTP `401` with `{ error: { code, message, requestId } }` -> AC-3
- [x] `POST /api/workspace/switch` with another clinic's `clinicId` where the user has no active membership -> returns HTTP `403`; with a clinic where the user has an active membership -> updates `sessions.active_clinic_id`, writes `workspace.switched` audit log, and returns updated context -> AC-5, AC-7
- [x] `PATCH /api/workspace/staff/[otherClinicMembershipId]` -> returns HTTP `404` with zero cross clinic data exposed -> AC-5
- [x] `PATCH /api/workspace/staff/[lastOwnerMembershipId]` with `{ active: false }` or `{ role: "DESK" }` -> returns HTTP `409` -> AC-6
- [x] Send 6 rapid `POST /api/auth/sign-in/email` requests from the same `x-forwarded-for` IP -> first 5 return `401`, 6th returns `429` backed by the `rate_limits` table -> AC-7
- [x] `pnpm clinic:provision --name "Pilot Clinic" --slug pilot-clinic --owner-email owner@pilot.example --owner-name "Dr. Pilot"` -> creates clinic, Owner user, scrypt credential account, membership, and `clinic.provisioned` audit log atomically -> AC-8
- [x] `pnpm check && pnpm build` -> passes ESLint, Prettier, TypeScript, all 32 unit tests, and Next.js production build without requiring live secrets at import time -> AC-1 through AC-8
- [x] `pnpm test:integration src/server/auth/__tests__/auth-workspace.integration.test.ts` -> all 4 PostgreSQL integration suites pass -> AC-1 through AC-8

## Acceptance-criteria coverage

- AC-1 covered by migration status, `/api/auth/ok`, sign up rejection, and `permissions.test.ts`
- AC-2 covered by sign in, cookie attributes, safe `next` redirect, generic error parity, and sign out steps
- AC-3 covered by unauthenticated `401`, disabled user rejection, and server side `activeClinicId` resolution
- AC-4 covered by Desk default permissions, `/settings` access restriction, and explicit `materials.price.read` grant
- AC-5 covered by cross clinic `POST /api/workspace/switch` (`403`) and cross clinic `PATCH /api/workspace/staff/[id]` (`404`)
- AC-6 covered by clinic settings update, staff creation with one time password, last owner `409`, self deactivation `409`, and immediate session revocation
- AC-7 covered by 6th request `429` rate limit and redacted `AuditLog` entries for auth, switch, staff, and settings events
- AC-8 covered by `pnpm db:seed` demo credentials and `pnpm clinic:provision` concierge onboarding
