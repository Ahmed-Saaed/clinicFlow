# 0007. Rationale: Public landing page and interactive sandbox demo

## Context

Release 1 delivers the core ClinicFlow product: authenticated clinic workspaces, appointment management and CSV import, WhatsApp reminders with signed webhooks, and the live Reception Desk plus Reminder Measurement screens. Right now, however, the root localized route (`/[locale]`) is only a starter card pointing to `/sign-in`, and onboarding is concierge only (no public self signup). A clinic owner or hiring manager visiting the site cannot understand what ClinicFlow does, cannot verify its privacy posture, and cannot try the product without being manually provisioned in the database.

Four concrete forces shape this decision:
1. **Ten second evaluation without setup**: Busy clinic owners in Egypt and technical reviewers need to click one button from the public landing page and immediately experience real bilingual Arabic RTL and English LTR operations, including the difference between Clinic Owner and Reception Desk permissions.
2. **Zero leakage and zero accidental messaging**: ClinicFlow handles real clinic operational data and integrates with the Meta WhatsApp Cloud API. A public sandbox must never expose real clinic rows, must never allow a real user to escalate roles, and must never trigger a real WhatsApp API call even when production runs in `WHATSAPP_PROVIDER_MODE=meta`.
3. **Egyptian Personal Data Protection Law No. 151 of 2020 readiness**: Clinics in Egypt are cautious about patient privacy and clinical records. Public legal pages must clearly state ClinicFlow's administrative only boundary (zero clinical data), consent and `STOP` opt out handling, hashed deletion tombstones, and fictional sandbox status in both Arabic and English.
4. **Operational simplicity on the existing stack**: ClinicFlow runs on Next.js 16, PostgreSQL 17 (Neon), Prisma 6, Better Auth, `next-intl`, and Inngest on Vercel `fra1`, with no Redis and no CMS. The solution should add zero new external services and zero database migrations.

## Options considered

### Option 1: Real Better Auth sandbox session on the seeded `isDemo = true` clinic with server guardrails and relative Cairo resets

Keep public landing, privacy, and terms pages as fast, database free Server Components inside `src/app/[locale]/`, and wire the Try Live Demo CTA to a rate limited `POST /api/demo/enter` endpoint that mints a real Better Auth session for the fictional `DEMO_IDS.clinic` (`isDemo = true`). Visitors use the exact production Desk, Appointments, and Measurement screens, switch between `OWNER` and `DESK` via a demo only `POST /api/demo/switch-role` endpoint from a persistent Demo Banner, and trigger mock only WhatsApp resends. A nightly Inngest cron plus stale day detection on entry resets demo rows relative to today in `Africa/Cairo`.

**Pros**:
- Zero duplicated frontend code; every Release 1 improvement (and future Release 3 and 4 screens) automatically works in the demo.
- Proves real end to end architecture (PostgreSQL, Prisma tenant isolation, Better Auth sessions, RBAC permissions, CSV import, and reconciled metrics) to both clinic buyers and hiring managers.
- Requires zero new database tables, zero migrations, and zero new infrastructure (reuses `Clinic.isDemo`, Better Auth's PostgreSQL `RateLimit` table, and Inngest).

**Cons**:
- Simultaneous sandbox visitors share the same fictional clinic state until a manual or nightly reset runs.
- Requires explicit server guardrails so visitors cannot lock out demo credentials or trigger live Meta WhatsApp sends.

### Option 2: Client side static mock sandbox (hardcoded JSON in browser state)

Build a separate `/[locale]/demo` route that renders a static or client state copy of the Desk and Measurement screens powered by hardcoded in memory fixtures, with no backend API calls or sessions.

**Pros**:
- Completely isolated per visitor browser tab with zero database writes and zero auth surface.
- Immune to visitor vandalism and requires no reset cron.

**Cons**:
- Forces duplicating or branching every workspace component to accept fake client state instead of real API calls, creating ongoing maintenance drift across Releases 1 through 4.
- Cannot demonstrate real CSV import, real server side RBAC enforcement, real audit logs, or real CSV export.

### Option 3: Ephemeral per visitor cloned demo clinics in PostgreSQL

On each Try Live Demo click, dynamically create a brand new `Clinic`, `User`, `ClinicMembership`, and full set of appointments, reminders, and message events in PostgreSQL, then garbage collect expired demo clinics via a background job.

**Pros**:
- Gives each visitor an isolated sandbox that cannot be affected by another concurrent visitor.
- Still exercises the real backend stack and UI.

**Cons**:
- Exposes the database to rapid row amplification from bots or repeated demo clicks, threatening Neon storage and compute budgets.
- Adds significant lifecycle complexity (dynamic user/session cleanup, orphan row pruning, and higher latency on demo launch) for a small early stage clinic product.

## Rationale

Option 1 fits every force in Context with the smallest operational footprint. Reusing `Clinic.isDemo = true` and the two seeded demo accounts already built in Spec `0002` and Spec `0004` means zero migrations, zero duplicated UI, and an authentic product showcase.

Four key design recommendations were made to close the known failure modes of a shared demo clinic:
- **Relative `Africa/Cairo` seeding plus stale day auto reset** (runner up: static hardcoded dates in `prisma/seed.ts`): Static dates cause `/desk` (which displays Today and Tomorrow in Cairo time) to appear completely empty the moment the calendar moves on. Anchoring demo fixtures to today and tomorrow in Cairo, paired with a nightly `02:00` Cairo Inngest reset and an automatic stale day check in `POST /api/demo/enter`, guarantees the Desk screen is always alive on first click.
- **Unconditional `MockWhatsAppAdapter` forcing on `isDemo = true`** (runner up: relying on env configuration alone): In production, real clinics need `WHATSAPP_PROVIDER_MODE=meta`, while the demo clinic must never send real WhatsApp messages. Enforcing the mock adapter in server code whenever `clinic.isDemo === true` and skipping demo clinics in the scheduled 18:00 cron makes accidental external sends structurally impossible.
- **UI composed hero preview plus `next/og` social image** (runner up: external stock photos or static PNG screenshots): Composing the landing page preview from ClinicFlow's real `StatusBadge`, `CairoTime`, and `BidiIsolate` components guarantees crisp Arabic RTL and English LTR parity with zero broken image paths, while `next/og` generates a branded social preview automatically.
- **PostgreSQL backed rate limiting and demo write guardrails** (runner up: in memory rate limits): In memory counters reset on every Vercel serverless cold start. Reusing the existing PostgreSQL `RateLimit` table protects `/api/demo/enter`, `/api/demo/switch-role`, and `/api/demo/reset` durably across instances without adding Redis, while blocking password and membership mutations on canonical demo users prevents one visitor from locking out others.
