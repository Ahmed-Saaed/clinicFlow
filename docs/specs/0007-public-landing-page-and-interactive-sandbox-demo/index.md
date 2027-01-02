# 0007. Public landing page and interactive sandbox demo

**Date**: 2027-01-02
**Status**: In Progress

## Summary

ClinicFlow will replace the starter home route with a bilingual Arabic RTL and English LTR public landing page, privacy and terms pages aligned with Egyptian Personal Data Protection Law No. 151 of 2020, and a one click interactive sandbox demo. Visitors launch the fictional Al Noor Dental Clinic in one click using a real server minted Better Auth session, switch freely between Owner and Desk roles from a persistent sandbox banner, and experience the real Desk, Appointments, and Measurement screens without setting up credentials. Strict server guards keep demo records isolated inside the `isDemo = true` clinic, force all demo reminders through the offline mock WhatsApp adapter, and reset demo data daily and on stale dates so the desk is always alive and clean.

## Requirements

**User stories**:
- As a clinic owner or hiring manager visiting ClinicFlow, I want a clear Arabic RTL and English LTR landing page with SEO metadata and a one click demo button so I can understand the product and test it in ten seconds without creating an account.
- As a sandbox visitor, I want to switch between Clinic Owner and Reception Desk views in one click and interact with realistic today and tomorrow appointments so I can see both role permissions and live operational workflows.
- As a clinic owner evaluating compliance, I want clear Arabic and English privacy and terms pages explaining zero clinical data boundaries and Egyptian Law No. 151 of 2020 readiness so I can trust how patient contact metadata is handled.
- As a ClinicFlow operator, I want strict server isolation between the demo clinic and real clinics, zero outbound Meta WhatsApp calls from demo data, and rate limited public demo endpoints so visitors can never affect real clinics or abuse the sandbox.

**Acceptance criteria**:
- **AC-1**: Public routes `/[locale]`, `/[locale]/privacy`, and `/[locale]/terms` render cleanly in both Arabic RTL (`/ar`) and English LTR (`/en`) inside a shared `PublicShell` (sticky header with brand mark, section anchors, `LocaleSwitcher`, Sign in link, and primary Try Live Demo button; mobile slide over `Sheet` drawer; and footer with legal and concierge contact links), using `design.md` tokens, logical CSS only, `DirectionalIcon`, `BidiIsolate`, `CairoTime`, and zero external stock images. The landing page presents the agreed six section order: Hero (with one click Owner and Desk demo launch plus a UI composed live Desk preview card), Operational Value Pillars (Release 1 live modules plus clearly badged Roadmap modules), How It Works (3 steps), Trust and Zero Clinical Data Guarantee (Egyptian Law No. 151 of 2020 readiness), Interactive Sandbox Callout, and Footer.
- **AC-2**: Public discoverability and SEO metadata are complete and localized: `/[locale]`, `/[locale]/privacy`, and `/[locale]/terms` export per route `generateMetadata` with localized `<title>`, `<meta name="description">`, `alternates.canonical`, `alternates.languages` (`ar`, `en`, `x-default`), Open Graph (`ar_EG` / `en_US`), and Twitter summary large image tags backed by a native `next/og` Open Graph image. `/[locale]` includes `SoftwareApplication` JSON LD structured data. `src/app/sitemap.ts` and `src/app/robots.ts` serve valid `/sitemap.xml` and `/robots.txt` (bypassing `src/proxy.ts` locale redirects) that index only public routes and disallow `/api/`, `/sign-in`, `/design-system`, and all authenticated workspace routes, while workspace and sign in layouts also emit `robots: { index: false, follow: false }`.
- **AC-3**: `/[locale]/privacy` and `/[locale]/terms` deliver complete, matching Arabic and English operational legal copy covering the ClinicFlow data processor role, strict zero clinical data boundary, Egyptian Law No. 151 of 2020 patient rights (consent, instant `STOP` opt out, deletion with hashed phone tombstones, audit logs), concierge onboarding terms, fictional sandbox disclaimer, and configurable contact email (`NEXT_PUBLIC_CONTACT_EMAIL`). All new public, legal, and demo keys maintain exact `messages/ar.json` and `messages/en.json` parity verified by `src/i18n/__tests__/messages.test.ts`.
- **AC-4**: `POST /api/demo/enter` (public, same origin checked, PostgreSQL IP rate limited to 15 requests per 60 seconds, returning `Cache-Control: no-store`) accepts `{ role?: "OWNER" | "DESK" }` (default `"OWNER"`), returns `404` when `DEMO_SANDBOX_ENABLED` resolves to `false`, refreshes stale demo dates automatically if the demo clinic's seeded appointments no longer cover today in `Africa/Cairo`, and mints a real signed `httpOnly` Better Auth session cookie for the requested fictional persona (`owner.demo@clinicflow.example` or `desk.demo@clinicflow.example`) bound to `DEMO_IDS.clinic` (`isDemo = true`), logging a zero PII `AuditLog` (`demo.entered`) and returning `{ role, redirectTo: "/desk" }`.
- **AC-5**: `WorkspaceShell` displays a calm, persistent Demo Sandbox Banner whenever `activeClinic.isDemo === true`, clearly stating that all records are fictional, exposing a one click Owner / Desk role switcher (`POST /api/demo/switch-role`), a Reset Demo button (`POST /api/demo/reset`), and an Exit Demo button (signs out and returns to `/[locale]`). `POST /api/demo/switch-role` requires an active session on the demo clinic belonging to a canonical demo user (`403` for any real clinic user), replaces the session with the target demo persona, logs `demo.role_switched`, and returns `{ role, redirectTo }` where switching from `OWNER` to `DESK` on `/settings` redirects cleanly to `/desk` instead of showing a `403` error.
- **AC-6**: `seedDemoClinic(prisma, { anchorDateUtc })` populates a rich fictional dataset anchored relative to `Africa/Cairo` today and tomorrow (at least 6 fictional appointments spanning Today and Tomorrow across `CONFIRMED`, `BOOKED`, `CANCELLED`, `SEEN`, `NO_SHOW`, and a `FAILED` reminder, plus 7 day Measurement history and at least 2 open `Needs Attention` free text replies in Arabic and English), with every patient name marked `(تجريبي)` or `(Demo)` and phones restricted to `+2010000001xx`. An Inngest daily cron at `02:00` `Africa/Cairo` and `POST /api/demo/reset` (gated to active demo sessions and globally rate limited to 1 reset per 5 minutes for `DEMO_IDS.clinic`, returning `429` with `Retry-After` when exceeded) atomically wipe visitor created rows scoped strictly to `DEMO_IDS.clinic` and re seed the clean relative baseline without touching any other clinic.
- **AC-7**: Strict sandbox isolation and safety invariants hold across the backend: (a) `reminder.service.ts` and the WhatsApp provider resolver unconditionally force `MockWhatsAppAdapter` whenever `clinic.isDemo === true`, even if `WHATSAPP_PROVIDER_MODE=meta`, and the scheduled 18:00 Cairo reminder cron excludes `isDemo = true` clinics; (b) when `ctx.activeClinic.isDemo === true`, server guards reject mutations that could lock out other visitors (changing demo passwords, deactivating or altering roles on canonical demo memberships, or editing demo clinic slug/core settings) with `403` (`DEMO_ACTION_RESTRICTED`) and cap demo CSV imports at 50 rows (`422`); (c) demo users hold memberships exclusively in `DEMO_IDS.clinic`, and `getTenantDb(ctx)` guarantees demo data never mixes with real clinics.
- **AC-8**: End to end Playwright and Vitest coverage verifies Arabic RTL and English LTR rendering on `/ar`, `/en`, `/ar/privacy`, `/en/privacy`, `/ar/terms`, `/en/terms`, valid `/robots.txt` and `/sitemap.xml`, one click demo entry into `/desk`, live Owner to Desk role switching (including clean redirect off `/settings`), mock only reminder resend inside the demo clinic, rate limit enforcement on `/api/demo/enter` and `/api/demo/reset`, and refusal of `/api/demo/switch-role` for real clinic users.

## Decision

**Chosen option**: Option 1: Real Better Auth sandbox session against the seeded `isDemo = true` clinic with one click entry, instant Owner and Desk role switching, relative Cairo demo seeding, and server enforced mock only messaging and write guardrails, paired with a `design.md` bilingual `PublicShell`, SEO metadata, and Law 151 legal pages.

Serve the public landing, privacy, and terms pages from `src/app/[locale]/(public)/` on top of the existing `next-intl` and `design.md` tokens, and power the interactive sandbox with real server minted Better Auth sessions scoped to `DEMO_IDS.clinic` (`isDemo = true`) so visitors experience the real Desk, Appointments, and Measurement screens while server guards prevent real WhatsApp sends, cross clinic leakage, or credential lockouts.

**Implementation skills**: `better-auth-best-practices` (`better-auth/skills`, `.agents/skills/better-auth-best-practices/`) · `better-auth-security-best-practices` (`better-auth/skills`, `.agents/skills/better-auth-security-best-practices/`) · `next-intl-app-router` (`liuchiawei/agent-skills`, `.agents/skills/next-intl-app-router/`) · `shadcn` (`shadcn-ui/ui`, `.agents/skills/shadcn/`) · `prisma-client-api` (`prisma/skills`, `.agents/skills/prisma-client-api/`) · `ask-sonner` (`emilkowalski/skills`, `.agents/skills/ask-sonner/`) · `vercel-react-best-practices` (`vercel-labs/agent-skills`, `.agents/skills/vercel-react-best-practices/`) · `web-design-guidelines` (`vercel-labs/agent-skills`, `.agents/skills/web-design-guidelines/`) · `vitest` (`antfu/skills`, `.agents/skills/vitest/`)

## Rationale

Reasoning and options: see [rationale.md](rationale.md).

## Feature design

**Data model sketch**:
Reuses the existing Spec `0002` and Spec `0004` Prisma schema with **zero new database migrations**:
- `Clinic` (`isDemo: Boolean`, `id = DEMO_IDS.clinic`): marks the single seeded sandbox clinic; all demo isolation, mock adapter forcing, and reset queries anchor strictly on `id = DEMO_IDS.clinic` AND `isDemo = true`.
- `User`, `Account`, `Session`, `ClinicMembership`: reuses the two canonical demo personas (`DEMO_IDS.ownerUser` as `OWNER` and `DEMO_IDS.deskUser` as `DESK`) with memberships exclusively in `DEMO_IDS.clinic`.
- `RateLimit` (existing Better Auth PostgreSQL rate limit table): stores durable per IP counters for `demo:enter:<ipHash>` (15 per 60s), `demo:switch:<ipHash>` (30 per 60s), and the global singleton cooldown `demo:reset:global` (1 per 300s) so limits survive Vercel serverless cold starts with zero extra infrastructure.
- `AuditLog` (append only): records `demo.entered`, `demo.role_switched`, and `demo.reset` (with `actorSource = MANUAL` or `JOB`) and zero raw PII in `metadata`.
- Demo freshness tracking: reads the latest `Appointment.startsAt` (or `AuditLog` `DEMO_CLINIC_SEEDED` / `demo.reset` `createdAt`) for `DEMO_IDS.clinic` to detect when the Cairo calendar day has rolled past the seeded anchor day.

**State transitions**:
- **Sandbox session lifecycle**:
  - `Anonymous visitor` on `/[locale]` -> clicks Try Live Demo (Owner or Desk) -> `POST /api/demo/enter` -> server validates `DEMO_SANDBOX_ENABLED`, checks IP rate limit and same origin, refreshes stale demo dates if needed, mints Better Auth session cookie for the chosen demo user -> browser navigates to `/[locale]/desk`.
  - `Active demo session (OWNER)` -> clicks Switch to Desk in Demo Banner -> `POST /api/demo/switch-role` `{ role: "DESK" }` -> server verifies `ctx.activeClinic.isDemo === true` and canonical demo user, revokes prior demo session, mints fresh session cookie for `desk.demo@clinicflow.example` -> client refreshes router (or navigates to `/desk` when currently on `/settings`).
  - `Active demo session (DESK)` -> clicks Switch to Owner -> `POST /api/demo/switch-role` `{ role: "OWNER" }` -> swaps session back to `owner.demo@clinicflow.example` -> client refreshes router (Owner nav items including `/settings` and Measurement CSV export appear immediately).
  - `Active demo session` -> clicks Exit Demo -> calls `authClient.signOut()` -> navigates back to `/[locale]`.
- **Demo data reset lifecycle**:
  - Triggered by (1) nightly Inngest cron `demo/reset-sandbox` at `02:00` `Africa/Cairo`, (2) stale Cairo day check on `POST /api/demo/enter`, or (3) visitor clicking Reset Demo (`POST /api/demo/reset`, globally throttled to once per 5 minutes).
  - Runs an atomic transaction scoped strictly to `clinicId = DEMO_IDS.clinic` that deletes visitor created operational rows (`MessageEvent`, `Reminder`, `Appointment`, `PatientConsent`, `PhoneTombstone`, `Patient`, `Notification`, `StockMovement`, `MaterialPriceObservation`, `ApprovalChaseTask`, `ApprovalRequest`) while preserving active demo `Session` rows so visitors are not logged out mid tour, then re runs `seedDemoClinic(prisma, { anchorDateUtc: nowUtc() })`.

**API surface**:
| Endpoint | Method | Key inputs | Key outputs | Auth | Key errors |
|---|---|---|---|---|---|
| `/api/demo/enter` | `POST` | JSON `{ role?: "OWNER" \| "DESK" }` (default `"OWNER"`) | `{ role, clinicName, redirectTo: "/desk" }` (`200`) + signed `Set-Cookie` (`Cache-Control: no-store`) | Public (same origin + IP rate limited) | `403` invalid origin, `404` demo disabled, `422` invalid role, `429` (`Retry-After`) rate limited |
| `/api/demo/switch-role` | `POST` | JSON `{ role: "OWNER" \| "DESK", currentPath?: string }` | `{ role, redirectTo }` (`200`) + rotated signed `Set-Cookie` (`Cache-Control: no-store`) | Active demo session (`isDemo = true` + canonical demo user) | `401` unauthenticated, `403` non demo clinic or non demo user, `404` demo disabled, `422`, `429` |
| `/api/demo/reset` | `POST` | Empty body | `{ resetAtUtc, dateCairo }` (`200`, `Cache-Control: no-store`) | Active demo session (`isDemo = true` + canonical demo user) | `401`, `403` non demo clinic, `404` demo disabled, `429` (`Retry-After`) global 5 min cooldown |
| `/sitemap.xml` | `GET` | None | XML sitemap for `/ar`, `/en`, `/ar/privacy`, `/en/privacy`, `/ar/terms`, `/en/terms` with `xhtml:link` alternates | Public | None |
| `/robots.txt` | `GET` | None | Crawling rules allowing public routes and disallowing `/api/` and workspace routes + sitemap URL | Public | None |

**Value sourcing**:
| Action | Value produced / displayed | Source |
|---|---|---|
| Public SEO metadata & sitemap (`/[locale]`, `/privacy`, `/terms`, `sitemap.ts`, `robots.ts`) | Canonical base URL (`metadataBase`, `alternates.canonical`, `sitemap` URLs) | `getPublicSiteUrl()` in `src/server/lib/env.ts` (`NEXT_PUBLIC_APP_URL` -> fallback `BETTER_AUTH_URL` -> fallback `http://localhost:3000`) |
| Public legal & concierge links (`/[locale]`, `/privacy`, `/terms`) | Contact email address | `getPublicContactEmail()` in `src/server/lib/env.ts` (`NEXT_PUBLIC_CONTACT_EMAIL` -> default `"hello@clinicflow.example"`) |
| Public landing hero preview (`/[locale]`) | Sample appointment times, statuses, and patient labels | Static localized translation keys in `messages/ar.json` and `messages/en.json` rendered with `StatusBadge`, `CairoTime`, and `BidiIsolate` (zero DB queries on public landing render so SSR stays fast and cacheable) |
| One click demo entry (`POST /api/demo/enter`) | Feature availability (`enabled`) and server credential for session minting | `getDemoSandboxEnv()` in `src/server/lib/env.ts` (`DEMO_SANDBOX_ENABLED` defaulting to `true` in dev/test and `false` in production unless explicitly `"true"`; `DEMO_USER_PASSWORD` required in production when enabled, falling back to `DEFAULT_DEMO_PASSWORD` in dev/test) |
| One click demo entry (`POST /api/demo/enter`) | Client IP bucket for rate limiting | First valid IP from `x-forwarded-for` / `x-real-ip` hashed with SHA 256 + `BETTER_AUTH_SECRET` before storing in PostgreSQL `RateLimit` (never logs raw IP) |
| Demo staleness check (`POST /api/demo/enter` & reset) | Today's Cairo calendar date (`YYYY-MM-DD`) | `getTodayCairoDateString()` from `src/server/lib/time.ts` compared against the Cairo date of `DEMO_IDS.appointment1.startsAt` in `DEMO_IDS.clinic` |
| Role switch (`POST /api/demo/switch-role`) | Allowed target user and safe post switch route | Hardcoded canonical map `{ OWNER: DEMO_IDS.ownerUser, DESK: DEMO_IDS.deskUser }`; if target is `DESK` and `currentPath` starts with `/settings`, returns `redirectTo: "/desk"`, else keeps `currentPath` (validated to known workspace path) |
| Demo WhatsApp safety (`reminder.service.ts` & Inngest cron) | Whether to force `MockWhatsAppAdapter` and skip scheduled sends | `Clinic.isDemo` boolean column loaded from PostgreSQL for `clinicId` |
| Demo Banner (`WorkspaceShell`) | Active demo flag, current role, and display labels | Server verified `activeClinic.isDemo` and `role` passed from `src/app/[locale]/(workspace)/layout.tsx` (`AuthContext`), localized via `messages/ar.json` and `messages/en.json` |

**Key invariants**:
- **Zero real WhatsApp sends from demo**: Any outbound reminder for a clinic with `isDemo = true` unconditionally routes to `MockWhatsAppAdapter`, and scheduled reminder crons skip `isDemo = true` clinics.
- **Zero cross tenant leakage**: Demo users belong strictly to `DEMO_IDS.clinic` (`isDemo = true`). Real clinic users can never invoke `/api/demo/switch-role` or `/api/demo/reset` (`403`).
- **Zero demo credential lockout**: When `ctx.activeClinic.isDemo === true`, server guards block password changes, membership deactivation/role changes on canonical demo users, and destructive clinic settings changes (`403 DEMO_ACTION_RESTRICTED`).
- **Never an empty demo desk**: Demo fixtures anchor to `Africa/Cairo` today and tomorrow; both nightly Inngest reset (`02:00` Cairo) and stale day detection in `POST /api/demo/enter` guarantee today and tomorrow appointments exist whenever a visitor enters.
- **Zero real patient data**: All demo patients use clearly labeled fictional names (`(تجريبي)` / `(Demo)`) and reserved fake phone numbers (`+2010000001xx`).
- **Public landing has zero DB coupling**: Rendering `/[locale]`, `/[locale]/privacy`, and `/[locale]/terms` requires zero database queries and zero auth secrets so public pages stay fast, indexable, and resilient.

**Security model**:
- **Public routes**: `/[locale]`, `/[locale]/privacy`, `/[locale]/terms`, `/sitemap.xml`, `/robots.txt`, and `/[locale]/opengraph-image` are publicly readable with zero PII and zero database access.
- **Public demo entry (`POST /api/demo/enter`)**:
  - Gated by `DEMO_SANDBOX_ENABLED`.
  - Enforces same origin check (`Origin` header must match `getAuthEnv().trustedOrigins` or `getPublicSiteUrl()`) to block cross site login CSRF.
  - Enforces PostgreSQL backed IP rate limit (15 requests / 60s, `429` + `Retry-After`).
  - Never returns or exposes `DEMO_USER_PASSWORD` to client code.
- **Demo role switch & reset (`/api/demo/switch-role`, `/api/demo/reset`)**:
  - Requires verified Better Auth session via `withApiAuth({})`.
  - Verifies `ctx.activeClinic.isDemo === true` AND `ctx.userId` is `DEMO_IDS.ownerUser` or `DEMO_IDS.deskUser` (`403` otherwise).
  - Rate limited via PostgreSQL `RateLimit` (30/60s per IP on switch; 1/300s global on reset).
- **Compliance scope**: Egyptian Personal Data Protection Law No. 151 of 2020 readiness. Privacy and terms pages explicitly document administrative only scope (zero clinical data), consent and `STOP` opt out mechanics, deletion tombstones, and audit logging. All demo lifecycle actions write zero PII `AuditLog` entries.

**Configuration required**:
- `DEMO_SANDBOX_ENABLED`: optional `"true"` | `"false"` switch (defaults to `"true"` in `development`/`test` and `"false"` in `production` until explicitly enabled).
- `DEMO_USER_PASSWORD`: server only password hashed into the two demo accounts by `prisma/seed.ts` and used server side to mint demo sessions (required in `production` when `DEMO_SANDBOX_ENABLED=true`; defaults to `DEFAULT_DEMO_PASSWORD` in `development`/`test`).
- `NEXT_PUBLIC_APP_URL`: optional canonical public site origin (e.g. `https://clinicflow.app`) for `metadataBase`, canonical URLs, `sitemap.xml`, `robots.txt`, and Open Graph metadata (falls back to `BETTER_AUTH_URL`, then `http://localhost:3000`).
- `NEXT_PUBLIC_CONTACT_EMAIL`: optional concierge onboarding and privacy contact email (defaults to `"hello@clinicflow.example"`).

**Critical test scenarios**:
- Happy path (public + SEO): Visiting `/ar`, `/en`, `/ar/privacy`, `/en/privacy`, `/ar/terms`, `/en/terms`, `/robots.txt`, and `/sitemap.xml` returns `200`, correct `dir="rtl"` / `dir="ltr"`, localized canonical and `hreflang` tags, and JSON LD script without triggering locale redirects on `robots.txt` or `sitemap.xml`, verifies **AC-1**, **AC-2**, **AC-3**.
- Happy path (one click demo + role switch): Clicking Try Live Demo on `/ar` or `/en` calls `POST /api/demo/enter`, sets a signed `httpOnly` session cookie, lands on `/[locale]/desk` with today and tomorrow fictional appointments and the Demo Banner visible, switches from Owner to Desk cleanly (redirecting off `/settings` to `/desk`), and triggers a manual reminder resend that executes through `MockWhatsAppAdapter` even when `WHATSAPP_PROVIDER_MODE=meta`, verifies **AC-4**, **AC-5**, **AC-6**, **AC-7**.
- Failure case (rate limit & stale reset): Exceeding 15 calls/min to `POST /api/demo/enter` or calling `POST /api/demo/reset` twice within 5 minutes returns `429` with `Retry-After`; entering when seeded demo appointments are from a prior Cairo day automatically resets the demo clinic to today before redirecting, verifies **AC-4**, **AC-6**.
- Auth and permission guard: A real clinic user calling `POST /api/demo/switch-role` or `POST /api/demo/reset` receives `403 Forbidden`; a demo session attempting to deactivate a canonical demo membership or change demo password receives `403` (`DEMO_ACTION_RESTRICTED`); when `DEMO_SANDBOX_ENABLED=false`, `/api/demo/enter` returns `404` and the landing page hides the Try Live Demo CTA, verifies **AC-4**, **AC-5**, **AC-7**, **AC-8**.

## Build plan

Ordered for the **Skateboard** approach: ship the safe demo backend and data reset foundation first, then the public landing, SEO, and legal pages, then wire the interactive one click demo entry and in app Demo Banner role switcher, and close with end to end verification.

1. Add lazy public/demo env helpers (`getPublicSiteUrl`, `getPublicContactEmail`, `getDemoSandboxEnv`) in `src/server/lib/env.ts` and upgrade `prisma/seed.ts` plus a shared `src/server/services/demo.service.ts` to seed rich relative to Cairo today/tomorrow fictional data (with deterministic `anchorDateUtc` option for tests), detect stale demo dates, and run atomic demo resets scoped strictly to `DEMO_IDS.clinic`, satisfies **AC-6**, **AC-7**.
2. Enforce backend sandbox safety guards: force `MockWhatsAppAdapter` for `clinic.isDemo === true` in `src/server/services/reminder.service.ts`, exclude `isDemo = true` clinics from the scheduled 18:00 Cairo Inngest reminder cron, add the nightly `02:00` Cairo `demo/reset-sandbox` Inngest cron, guard demo staff/settings/password mutations (`403 DEMO_ACTION_RESTRICTED`), and cap demo CSV imports at 50 rows, satisfies **AC-6**, **AC-7**.
3. Build PostgreSQL backed demo rate limiting and Route Handlers `POST /api/demo/enter`, `POST /api/demo/switch-role`, and `POST /api/demo/reset` (with same origin check, strict canonical demo user verification, `Cache-Control: no-store`, and zero PII `AuditLog` writes), satisfies **AC-4**, **AC-5**, **AC-6**, **AC-7**.
4. Build `PublicShell`, the bilingual 6 section landing page (`src/app/[locale]/page.tsx`) with UI composed live Desk preview card and one click Owner/Desk demo launchers, plus `/[locale]/privacy` and `/[locale]/terms` (Egyptian Law No. 151 of 2020 readiness) with full `messages/ar.json` and `messages/en.json` parity, satisfies **AC-1**, **AC-3**.
5. Add localized SEO metadata (`generateMetadata`, canonical and `hreflang` alternates, Open Graph, Twitter cards), `SoftwareApplication` JSON LD, native `next/og` Open Graph image, `src/app/sitemap.ts`, `src/app/robots.ts`, and `noindex` metadata on workspace and sign in layouts, satisfies **AC-2**.
6. Add the persistent Demo Sandbox Banner to `WorkspaceShell` (`src/components/workspace/workspace-shell.tsx`) with one click Owner/Desk role switcher (including safe redirect off `/settings` when switching to `DESK`), Reset Demo button, and Exit Demo action, satisfies **AC-5**.
7. Write Vitest integration tests (demo entry, rate limits, stale auto reset, mock WhatsApp forcing, non demo `403` isolation, demo write guardrails, message key parity) and Playwright RTL/LTR E2E tests covering public pages, SEO routes, one click demo launch, and role switching, satisfies **AC-1**, **AC-2**, **AC-3**, **AC-4**, **AC-5**, **AC-6**, **AC-7**, **AC-8**.

## Consequences

**Positive**:
- Busy clinic owners and hiring managers can evaluate the real bilingual Desk, Appointments, and Measurement workflows in one click with zero credential setup or duplicated mock UI.
- Public Arabic and English landing, privacy, and terms pages make ClinicFlow immediately shareable, search indexable, and transparent on zero clinical data and Law 151 readiness.
- Zero new database migrations or external infrastructure (Redis, object storage, CMS) are needed because existing `Clinic.isDemo`, Better Auth `RateLimit`, and Inngest cover every requirement.

**Negative / tradeoffs**:
- Because all sandbox visitors share one `isDemo = true` clinic, two simultaneous visitors may see each other's temporary edits until the next Reset Demo click or nightly 02:00 Cairo reset.
- Production deployments that enable the public sandbox must configure `DEMO_SANDBOX_ENABLED=true`, `DEMO_USER_PASSWORD`, and run `pnpm db:seed` (with `ALLOW_PROD_SEED=true`) once to provision the fictional clinic.
- Adding a persistent Demo Banner slightly reduces vertical viewport height inside `WorkspaceShell` when viewing the demo clinic.

**Neutral**:
- Existing `prisma/seed.ts` unit/integration tests that expect fixed dates will pass an explicit `anchorDateUtc` option so test assertions remain deterministic while live sandbox resets use `nowUtc()`.
- `src/app/[locale]/page.tsx` replaces the temporary starter card from Spec `0003`; the `/[locale]/design-system` dev route remains accessible directly in development.

## Follow-up

- [ ] When Release 3 (Materials, stock & supplier prices) and Release 4 (Insurance pre approval chasing) ship, update the landing page value pillars to move those modules from "Roadmap" to "Live" and expand the demo banner tour highlights.
- [ ] Consider adding a lightweight concierge pilot request form backed by email or CRM once pilot volume outgrows the `mailto:` contact link (deferred to keep Release 2 zero dependency).
