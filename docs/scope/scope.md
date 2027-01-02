# Scope: ClinicFlow

<!--
  WELCOME TO YOUR LIVING SCOPE FILE
  This file is the master map of WHAT you are building and in WHAT ORDER.
  It intentionally stays high level and never locks in specific libraries, frameworks, or hosts.
  Each step below is a recommendation you may run or skip.

  HOW THE WORKFLOW COMMANDS WORK TOGETHER:
  - /scope       : This file. Plans what to build, in what order, and tracks progress.
  - /architect   : Designs one feature that "needs a decision" and writes its detailed spec in docs/specs/.
  - /audit       : Reads your scaffolded code and records your coding standards and tooling in AGENTS.md.
  - /develop     : Builds the code for one feature, following its spec and AGENTS.md.
  - /check verify: Runs the real app to prove every acceptance criterion works.
  - /test        : Writes automated tests for the feature you just built.
  - /check review: Runs a fresh model code review (used on GA features).
  - /document    : Writes human facing release notes or PR prose (used on GA features).
  - /sync        : Updates AGENTS.md and reconciles this scope after you finish a feature.
-->

ClinicFlow is an administrative operations product for small private clinics in Egypt. It handles appointment reminders, material stock and supplier price tracking, and insurance pre approval chasing, with zero clinical data and Arabic RTL plus English LTR support from day one.

<!--
  BUILD APPROACH (Skateboard):
  You chose Skateboard. Instead of building half of every module at once, you ship the smallest
  complete product a real clinic could actually use (Release 1: appointment reminders and the desk screen),
  then make it easy to demo and sell (Release 2: landing page and interactive sandbox),
  and then grow it release by release (Release 3: materials and prices, Release 4: insurance chasing).
-->
**Build approach:** Skateboard (ship the smallest complete product a real clinic can use first, then grow it release by release).

<!--
  WORKFLOW DEFAULT (Beta):
  Every feature runs /check verify and /test after /develop by default.
  Two high risk features (Authentication and WhatsApp webhooks) carry a "GA" tag, which adds
  a fresh model /check review and /document so your security and messaging paths stay rock solid.
-->
**Workflow:** Beta (`/check verify`, then `/test` after `/develop`). The project default level of rigor. `/architect` is the recommended first stop for a feature with a real decision, but skippable when you already know the build. Any feature can carry its own tag (such as `· GA`) to do more or less.

_These are recommendations to keep your build orderly, not requirements. Skip anything that does not fit: if you already know how to build a feature, use `/develop` and skip `/architect`. You decide when a feature is `done`._

## At a glance

<!--
  QUICK INDEX:
  Read this table whenever you return to the project to see where everything stands.
  Build order is simply top to bottom. Status moves from planned to in-progress to done.
-->

| # | Feature | Phase | Status |
|---|---|---|---|
| 1 | Stack & architecture | Foundation | done |
| 2 | Coding standards & tooling | Foundation | done |
| 3 | Data model | Foundation | done |
| 4 | Design system & UI foundation | Foundation | done |
| 5 | Authentication & clinic workspace | Release 1 | in-progress |
| 6 | Appointments & CSV import | Release 1 | in-progress |
| 7 | WhatsApp reminders & webhook loop | Release 1 | in-progress |
| 8 | Desk screen & reminder measurement | Release 1 | done |
| 9 | Public landing page & interactive sandbox demo | Release 2 | done |
| 10 | Materials, suppliers & stock ledger | Release 3 | done |
| 11 | Supplier price observations & alerts | Release 3 | done |
| 12 | Insurers, approval requests & chase list | Release 4 | in-progress |

## Foundations

<!--
  WHY FOUNDATIONS COME FIRST:
  Even with a Skateboard approach, you need solid ground before building features.
  Cheaper foundations go first: pick the stack and boot the empty app, lock in code quality tools,
  design the core database schema (the hardest thing to redo later), and set up Arabic RTL UI basics.
-->

### 1. Stack & architecture · done
spec [0001](../specs/0001-stack-and-architecture/index.md) · code in src/ and prisma/
<!--
  STEP 1: Run /architect here to choose your exact web framework, API style, database, ORM,
  background job strategy, and hosting setup based on TECHNICAL_SPEC.md.
  After /architect writes the spec, /develop scaffolds only the minimal runnable skeleton
  (including basic health checks and safe error logging) without installing every future library yet.
-->
Decide the technical stack and scaffold a runnable project with health checks and safe structured logging so every later release builds on real structure.
**Done when:** the stack decision is recorded in a spec, the empty scaffold boots locally, passes build, exposes a health check, and keeps all secrets in environment variables.
- [x] Decide the stack (spec): `/architect stack & architecture`
- [x] Scaffold from the decision: `/develop stack & architecture`
- [x] Verify it (skipped): `/check verify stack & architecture`
- [x] Test it (skipped): `/test stack & architecture`

### 2. Coding standards & tooling · done
code in AGENTS.md, eslint.config.mjs, vitest.config.ts, playwright.config.ts, .github/workflows/ci.yml
<!--
  STEP 2: Always runs right AFTER the scaffold exists, never before.
  /audit inspects your real scaffolded files and writes your project conventions into root AGENTS.md.
  Then /develop tooling installs linting, formatting, strict type checking, and pre-commit checks
  so every line of code you write afterward stays clean and portfolio grade.
-->
Capture real project conventions from the scaffolded codebase (including clear, plain language comments throughout all code so every step is easy to understand), then install linting, formatting, strict type checking, and pre-commit enforcement.
**Done when:** root `AGENTS.md` reflects the real scaffolded stack and code commenting standard, and type check, lint, format, and build commands all run clean.
- [x] Capture conventions + tooling choices: `/audit`
- [x] Install tooling: `/develop coding standards & tooling`

### 3. Data model · done
spec [0002](../specs/0002-core-data-model/index.md) · code in prisma/, src/server/db/, and src/server/lib/
<!--
  STEP 3: The most important design decision in the project.
  Here /architect designs the core tables, constraints, and relationships:
  clinic_id on every row from migration one, UTC timestamps, EGP integer minor units for money,
  E.164 phone numbers, consent and tombstone flags, idempotency keys, and zero clinical columns anywhere.
-->
Define the core database schema and constraints for clinics, users, memberships, patients, appointments, reminders, message events, materials, suppliers, stock movements, price observations, insurers, approvals, and audit logs.
**Done when:** migrations apply cleanly, every tenant table carries `clinic_id`, money uses integer minor units, timestamps use UTC, unique constraints guard idempotency, and no clinical field exists anywhere.
- [x] Design it (spec): `/architect data model`
- [x] Build it: `/develop data model`
  - [x] Baseline Prisma schema and SQL migration with composite FKs, partial unique indexes, and CHECK constraints (AC-1, AC-2, AC-4, AC-5, AC-6, AC-7)
  - [x] Environment config, error classes, Cairo date helper, and E.164 phone plus HMAC tombstone helpers (AC-4, AC-6)
  - [x] Strict tenant scoped Prisma wrapper `getTenantDb(ctx)` and `getSystemDb()` (AC-2, AC-3)
  - [x] Idempotent demo clinic seed script and PostgreSQL integration tests (AC-1 through AC-8)
- [x] Verify it: `/check verify data model`
- [x] Test it: `/test data model`

### 4. Design system & UI foundation · done
spec [0003](../specs/0003-design-system-and-ui-foundation/index.md) · code in design.md, messages/, src/i18n/, src/lib/format/, src/components/, and src/app/[locale]/
<!--
  STEP 4: Arabic RTL cannot be bolted on at the end without breaking layouts.
  Here /architect creates design.md covering logical CSS properties (start and end, never left or right),
  bidi isolation for phone numbers and times, Africa/Cairo 12 hour formatting, accessible base components,
  and clear loading, empty, validation, and error states.
-->
Establish the visual language, Arabic RTL and English LTR layout rules, logical CSS conventions, Cairo timezone formatting, and accessible base components so every screen feels trustworthy and cohesive.
**Done when:** `design.md` defines colors, typography, spacing, and RTL rules, base UI components support keyboard focus and both directions, and numbers plus times render cleanly inside Arabic text.
- [x] Design it (spec): `/architect design system & UI foundation`
- [x] Build it: `/develop design system & UI foundation`
  - [x] Root `design.md`, Clinical Calm Teal tokens, and IBM Plex Arabic/Latin typography setup (AC-1, AC-5)
  - [x] `next-intl` `/ar` and `/en` routing, `src/proxy.ts` API bypass, localized 404, and loud missing key handling (AC-2, AC-3)
  - [x] Browser safe Cairo time, smart EGP, and Egyptian phone formatters with UAX #9 safe bidi isolation (AC-4)
  - [x] Radix `shadcn/ui` starter kit, ClinicFlow primitives, `ClinicShell`, and dev only design system showcase (AC-5, AC-6, AC-7, AC-8)
- [x] Verify it (skipped): `/check verify design system & UI foundation`
- [x] Test it (skipped): `/test design system & UI foundation`

## Release 1: Sellable appointment reminders (the skateboard)

<!--
  RELEASE 1 GOAL (THE SKATEBOARD):
  This is the smallest complete product a real clinic in Egypt can actually pay to pilot.
  A clinic logs in, imports or enters tomorrow's appointments, sends approved WhatsApp reminders,
  receives patient confirmations or cancellations automatically, and works the day from the Desk screen.
  Nothing from materials, insurance, or recall is needed yet to prove real value.
-->

### 5. Authentication & clinic workspace · in-progress · GA
spec [0004](../specs/0004-authentication-and-clinic-workspace/index.md) · code in prisma/, scripts/provision-clinic.ts, src/server/auth/, src/server/services/workspace.service.ts, src/app/api/, src/components/, and src/app/[locale]/
<!--
  WHY THIS IS TAGGED GA:
  Auth and tenant isolation protect real clinic and patient data.
  Tagging it GA means after /develop, /check verify, and /test, it also gets a fresh model /check review
  and /document. Concierge onboarding means you create clinic workspaces manually for now (no self serve signup).
-->
Sign in staff members, attach them to their clinic workspace, and enforce Owner, Desk, and Operator permissions plus strict server side tenant isolation on every request.
**Done when:** staff can sign in and sign out safely, every query derives `clinic_id` from authenticated membership rather than client input, cross clinic access is blocked, and role permissions are enforced on the server.
- [x] Design it (spec): `/architect authentication & clinic workspace`
- [x] Build it: `/develop authentication & clinic workspace`
  - [x] Better Auth Prisma migration, lazy auth env, secure cookies, database rate limits, and `/api/auth/[...all]` (AC-1, AC-2, AC-7)
  - [x] Server side `AuthContext`, canonical permission matrix, and `withApiAuth` guards (AC-3, AC-4)
  - [x] Workspace service and APIs for clinic switching, staff management, last owner guard, settings, and audit logs (AC-4, AC-5, AC-6, AC-7)
  - [x] Bilingual sign in, workspace shell wiring, Owner settings UI, concierge provisioning CLI, demo credentials, and integration tests (AC-1 through AC-8)
- [x] Verify it: `/check verify authentication & clinic workspace`
- [x] Test it: `/test authentication & clinic workspace`
- [ ] Review it (fresh model): `/check review authentication & clinic workspace`
- [x] Document it: `/document authentication & clinic workspace`

### 6. Appointments & CSV import · in-progress
code in src/server/lib/csv.ts, src/server/lib/time.ts, src/server/services/appointment.service.ts, src/app/api/appointments/, src/app/api/doctors/, src/components/appointments/, and src/app/[locale]/(workspace)/appointments/
<!--
  NO SPEC NEEDED HERE:
  Once the Data model and Design system specs exist, appointment CRUD and CSV import follow decided patterns.
  Clinics live in Excel and paper diaries, so forgiving CSV upload with duplicate protection
  (matched on clinic, phone, and start time) is essential for real adoption.
-->
Create, edit, cancel, and list clinic appointments, and import appointment batches from CSV with preview, E.164 phone normalization, and duplicate protection.
**Done when:** staff can add or update appointments manually, importing a 20 row CSV creates 20 rows, re importing the same file creates zero duplicates, and all times display in `Africa/Cairo`.
- [x] Build it: `/develop appointments & CSV import`
- [ ] Verify it: `/check verify appointments & CSV import`
- [x] Test it: `/test appointments & CSV import`

### 7. WhatsApp reminders & webhook loop · in-progress · GA
spec [0005](../specs/0005-whatsapp-reminders-and-webhook-loop/index.md) · code in src/server/lib/whatsapp-templates.ts, src/server/integrations/whatsapp/, src/server/services/reminder.service.ts, src/server/services/whatsapp-webhook.service.ts, src/server/inngest/, src/app/api/inngest/, src/app/api/webhooks/whatsapp/, and src/app/api/appointments/[appointmentId]/reminders/
<!--
  WHY THIS NEEDS A SPEC AND GA TAG:
  This is the heart of ClinicFlow and touches external messaging, security, and patient consent.
  /architect will design the scheduled 18:00 Cairo job, approved template rendering, idempotent send key,
  signed inbound webhook, confirm and cancel matching by provider message id, STOP keyword opt out,
  and bounded retries so a clinic never sends duplicate or unauthorized messages.
-->
Send scheduled WhatsApp reminders using clinic approved templates, verify signed inbound webhooks, match confirm and cancel replies by provider message id, enforce STOP opt outs before every send, and capture unhandled text replies.
**Done when:** running the reminder job twice sends once and skips duplicates, unsigned webhooks return 401, duplicate webhook deliveries store one event, confirm and cancel update appointments within 5 seconds, STOP blocks future sends, and failed sends retry cleanly then surface error codes.
- [x] Design it (spec): `/architect whatsapp reminders & webhook loop`
- [x] Build it: `/develop whatsapp reminders & webhook loop`
  - [x] Lazy WhatsApp and Inngest env, `RateLimitError`, Pino redaction, versioned AR/EN templates, STOP normalizer, and Mock plus Meta provider adapters (AC-3, AC-5, AC-7, AC-8)
  - [x] Reminder service eligibility, idempotent creation, atomic retries, failure notifications, and hourly Cairo Inngest cron plus send worker (AC-1, AC-2, AC-3, AC-4)
  - [x] Signed Meta GET/POST webhook with per event deduplication, strict `context.id` confirm and cancel, STOP opt out, free text capture, and monotonic status updates (AC-5, AC-6, AC-7)
  - [x] Authenticated staff reminder list, template preview, hourly rate limited manual resend APIs, and Vitest integration test suite (AC-1 through AC-8)
- [x] Verify it: `/check verify whatsapp reminders & webhook loop`
- [x] Test it: `/test whatsapp reminders & webhook loop`
- [ ] Review it (fresh model): `/check review whatsapp reminders & webhook loop`
- [x] Document it: `/document whatsapp reminders & webhook loop`

### 8. Desk screen & reminder measurement · done
spec [0006](../specs/0006-desk-screen-and-reminder-measurement/index.md) · code in src/server/services/desk.service.ts, src/server/services/measurement.service.ts, src/app/api/desk/, src/app/api/measurement/, src/components/desk/, src/components/measurement/, src/app/[locale]/(workspace)/desk/, and src/app/[locale]/(workspace)/measurement/
<!--
  WHY THIS MATTERS FOR SALES:
  The Desk screen is what receptionists keep open all day, and the Measurement screen is what proves
  to the clinic owner that ClinicFlow is reducing no shows and paying for itself.
  /architect will design the fast status refresh strategy, needs attention queue, manual resend limit,
  and exportable message log.
-->
Give the desk a live daily view of today and tomorrow appointments with delivery status, a needs attention list for free text replies, rate limited manual resend, no show marking, and a measurement screen with CSV message log export.
**Done when:** desk staff see live confirm, cancel, and failure statuses without reloading, free text replies appear verbatim in needs attention, manual resend is capped at once per appointment per hour, future no shows are refused, measurement totals match the message log, and both Arabic RTL and English LTR layouts pass visual review.
- [x] Design it (spec): `/architect desk screen & reminder measurement`
- [x] Build it: `/develop desk screen & reminder measurement`
  - [x] Desk and needs attention service plus Route Handlers with embedded open queue and atomic resolve (AC-1, AC-3)
  - [x] Live bilingual Desk UI with single 5 second visibility aware poll, quick status actions, and Reminder Drawer resend flow (AC-2, AC-3, AC-4, AC-5, AC-8)
  - [x] Measurement service, reconciled cohort summary, paginated message log, and owner/auditor gated Excel safe CSV export (AC-6, AC-7)
  - [x] Measurement UI, sidebar navigation, Arabic/English translations, and Vitest plus Playwright verification (AC-1 through AC-8)
- [x] Verify it: `/check verify desk screen & reminder measurement`
- [x] Test it: `/test desk screen & reminder measurement`

## Release 2: Portfolio showcase & sales demo

<!--
  RELEASE 2 GOAL (MAKING IT SELLABLE AND PORTFOLIO READY):
  Once Release 1 works end to end, you need a way for busy clinic owners and hiring managers
  to understand and test ClinicFlow in ten seconds without setting up WhatsApp credentials or touching real data.
-->

### 9. Public landing page & interactive sandbox demo · done
spec [0007](../specs/0007-public-landing-page-and-interactive-sandbox-demo/index.md) · code in prisma/seed.ts, src/server/lib/env.ts, src/server/lib/seo.ts, src/server/services/demo.service.ts, src/server/inngest/functions/demo-reset.ts, src/app/api/demo/, src/app/sitemap.ts, src/app/robots.ts, src/components/public/, src/components/workspace/demo-sandbox-banner.tsx, and src/app/[locale]/
<!--
  WHY THIS COMES RIGHT AFTER RELEASE 1:
  Putting this in Release 2 lets you start pitching clinics and sharing your portfolio immediately
  while you build Releases 3 and 4. Includes SEO metadata, clear Arabic and English copy,
  privacy and terms basics for Egyptian Law 151 of 2020 readiness, and a safe seeded demo clinic
  with an Owner and Desk view switcher.
-->
Ship an Arabic and English public landing page with SEO metadata, privacy and terms pages, and a one click interactive sandbox demo preloaded with clearly labeled fictional clinic data and a role switcher.
**Done when:** public pages render cleanly in Arabic RTL and English LTR with proper SEO metadata, visitors can launch the fictional demo clinic in one click and switch between Owner and Desk views, demo records never mix with real clinics, and zero real patient data exists anywhere.
- [x] Design it (spec): `/architect public landing page & interactive sandbox demo`
- [x] Build it: `/develop public landing page & interactive sandbox demo`
  - [x] Public/demo env config, relative Cairo demo seeding, atomic reset, mock only WhatsApp enforcement, and demo write guardrails (AC-6, AC-7)
  - [x] PostgreSQL rate limited `/api/demo/enter`, `/api/demo/switch-role`, and `/api/demo/reset` endpoints plus nightly Inngest reset cron (AC-4, AC-5, AC-6, AC-7)
  - [x] Bilingual `PublicShell`, 6 section landing page with live Desk preview card, Law 151 privacy and terms pages, SEO metadata, JSON LD, `next/og`, sitemap, and robots (AC-1, AC-2, AC-3)
  - [x] Persistent `WorkspaceShell` Demo Sandbox Banner with Owner/Desk role switcher, Reset Demo, Exit Demo, plus Vitest and Playwright verification (AC-1 through AC-8)
- [x] Verify it: `/check verify public landing page & interactive sandbox demo`
- [x] Test it: `/test public landing page & interactive sandbox demo`

## Release 3: Materials, stock & supplier price control

<!--
  RELEASE 3 GOAL (CASH IMPACT FOR CLINIC OWNERS):
  Clinic owners feel stockouts and surprise supplier price hikes directly in their pocket.
  Adding this release turns ClinicFlow from a reminder tool into a daily cost control system.
-->

### 10. Materials, suppliers & stock ledger · done
spec [0008](../specs/0008-materials-suppliers-and-stock-ledger/index.md) · code in src/server/services/material.service.ts, src/server/services/supplier.service.ts, src/server/services/stock-ledger.service.ts, src/server/services/notification.service.ts, src/server/inngest/functions/stock-jobs.ts, src/app/api/materials/, src/app/api/suppliers/, src/app/api/notifications/, src/components/materials/, src/components/workspace/notification-bell.tsx, and src/app/[locale]/(workspace)/materials/
<!--
  WHY THIS NEEDS A SPEC:
  Stock is an append only movement ledger, never a mutable number that gets overwritten.
  /architect will design the movement projection, nightly drift check, negative stock clinic setting,
  and deduplicated low stock alerts with one time escalation after 7 days.
-->
Manage the clinic material catalogue and suppliers, track stock exclusively through an append only movement ledger, check on hand totals nightly, and raise deduplicated low stock alerts when stock crosses below threshold.
**Done when:** every stock change writes a movement row with actor and reason, deleting a material with history is refused in favor of archiving, crossing a threshold twice raises one alert, acknowledging closes it until a new crossing, unacknowledged alerts escalate once after 7 days, and the nightly check confirms zero drift.
- [x] Design it (spec): `/architect materials, suppliers & stock ledger`
- [x] Build it: `/develop materials, suppliers & stock ledger`
  - [x] Materials and suppliers CRUD, active name uniqueness, history guarded delete, and archive/restore services plus APIs (AC-1, AC-2)
  - [x] Row locked append only stock movement ledger, negative stock guard, threshold crossing detection, and deduplicated low stock alerts (AC-3, AC-4)
  - [x] Notification inbox, read/acknowledge APIs, nightly projection drift check, daily below threshold digest, 7 day escalation job, and demo seed baseline (AC-5, AC-6, AC-7)
  - [x] Bilingual `/[locale]/materials` workspace, Movement Ledger Drawer, header notification bell, clinic stock settings controls, and Vitest plus Playwright verification (AC-1 through AC-8)
- [x] Verify it: `/check verify materials, suppliers & stock ledger`
- [x] Test it: `/test materials, suppliers & stock ledger`

### 11. Supplier price observations & alerts · done
code in src/server/services/price-observation.service.ts, src/server/services/price-alert-rule.service.ts, src/app/api/materials/[materialId]/prices/, src/app/api/materials/price-alert-rules/, src/components/shared/price-observation-display.tsx, src/components/materials/material-prices-drawer.tsx, and src/components/materials/price-alert-rules-panel.tsx
<!--
  NO SPEC NEEDED HERE:
  The calculation rules, integer EGP storage, supplier independence, zero price edge case,
  and alert deduplication are already thoroughly specified in PRD.md and TECHNICAL_SPEC.md,
  and this builds directly on the Materials and Notification foundation.
-->
Record append only supplier price observations in EGP minor units with mandatory observed date and source reference, display chronological price history per supplier with no market averages, and send deduplicated percentage change alerts to authorized users.
**Done when:** saving a price without a source or date is rejected, every price display includes its observed date and source type, different suppliers and currencies never compare against each other, zero prior price never divides by zero, duplicate submissions create one alert per eligible user, and unauthorized receptionists cannot read or write prices.
- [x] Build it: `/develop supplier price observations & alerts`
- [x] Verify it: `/check verify supplier price observations & alerts`
- [x] Test it: `/test supplier price observations & alerts`

## Release 4: Insurance pre approval chasing

<!--
  RELEASE 4 GOAL (CLOSING THE FOURTH CLERICAL PAIN):
  Pre approvals stuck with insurers delay clinic cash flow.
  This release tracks turnaround clocks and daily chase tasks strictly as operational metadata,
  keeping clinical diagnoses and attachments completely out of ClinicFlow.
-->

### 12. Insurers, approval requests & chase list · in-progress
code in src/server/services/insurer.service.ts, src/server/services/approval.service.ts, src/server/inngest/functions/approval-jobs.ts, src/app/api/insurers/, src/app/api/approval-requests/, src/app/api/patients/, src/components/approvals/, and src/app/[locale]/(workspace)/approvals/
<!--
  NO SPEC NEEDED HERE:
  Extends your existing clinic scoped CRUD, read time calculations, and idempotent daily job patterns.
  Strict guardrail: zero free clinical text columns and zero medical attachments.
-->
Manage insurer turnaround rules, track approval requests by insurer service code with read time hours waiting, generate at most one chase task per overdue approval per day, require close reasons for rejections or abandonments, and show a daily summary grouped by insurer.
**Done when:** approvals store no clinical text or attachments, hours waiting is computed at read time and never stored, overdue approvals sort by longest wait first, running the chase job twice creates one task per approval, rejecting without a reason is refused, and daily insurer counts match the live chase list.
- [x] Build it: `/develop insurers, approval requests & chase list`
- [x] Verify it: `/check verify insurers, approval requests & chase list`
- [x] Test it: `/test insurers, approval requests & chase list`

## Deferred
<!--
  OUT OF SCOPE FOR THIS PASS:
  Keeping these written down here prevents scope creep while proving you thought ahead.
  Run bare /scope anytime after shipping a release to promote one of these into the active plan.
-->
Out of scope for the current build pass, kept so the plan stays honest.
- **Dormant patient recall (F2)**: batch marketing recall for lapsed patients once clinics have clean visit history and recorded marketing consent · needs a decision
- **Billing & self serve plans**: in app clinic signup and recurring subscription billing after at least three clinics pay via concierge invoicing · needs a decision · GA
- **Enquiry & interaction pipeline**: track inbound patient enquiries and follow up tasks only after a paying clinic asks for it · needs a decision
- **Operator reliability console**: dedicated multi clinic job dashboard, webhook replay tools, and deep observability once multiple clinics run live · needs a decision
- **Product analytics & automated error tracking**: third party event analytics and remote crash reporting once live pilot traffic starts · needs a decision

## Legend

**The decision box.** Every feature carries at most one, the sub task whose label ends with `(spec)`. Its wording varies (`Design it (spec)` normally, `Decide the stack (spec)` on Stack & architecture), so skills locate it by that `(spec)` suffix, never by an exact label. Every other box is an execution box and `/architect` never ticks one.

**Feature lifecycle**: the scope updates as a feature moves; each row is what it shows and who sets it:

| State | Set by | The feature shows |
|---|---|---|
| `planned` · needs a decision | `/scope` | one box: `Design it (spec): /architect <feature>` |
| `in-progress` (designed) | **`/architect` at spec capture** | `Design it` ticked; spec linked; `Build it: /develop <feature>` + **2 to 5 milestones**; the tier's closing boxes (`Verify it` Alpha+, `Test it` Beta+, `Review it` + `Document it` GA); any surfaced follow up enrolled |
| `in-progress` (building) | `/develop` | milestone sub boxes tick one by one; code pointer filled |
| `in-progress` (verified) | `/check verify` | `Build it` + milestones ticked; `Verify it` ticked |
| `done` | **you, when you decide it is** (any skill sets it when you say so); `/sync` reconciles | boxes you ran ticked, skipped ones marked skipped; the tier's last stage (`Prototype` after `/develop`; `Alpha` after `/check verify`; `Beta` or `GA` after `/test`) is the suggested point to call it done; `/sync` captures conventions |

- **Next step** = the first unticked box (always a command or a tracked milestone).
- **needs a decision** = run `/architect` first; otherwise straight to `/develop` (or `/audit` for standards & tooling). The tag drops once the spec is captured.
- **Atomic build tasks live in the spec's `## Build plan`, not here**: the scope carries only the milestone rollup.
- **Status** `planned` to `in-progress` to `done`, plus `existing` (pre workflow) and `dropped` (removed from scope, kept for history).
- **Approach tag** beside a heading (such as `· Facade`) overrides the project default for that feature; no tag = inherits it.
- **Workflow tier tag** beside a heading (such as `· GA`, `· Prototype`) sets that one feature's rigor above or below the project default; no tag inherits the default. It decides the feature's check boxes and each skill's next suggestion.
- **Workflow** (header line) is the project default, what runs after `/develop`: **Prototype** = nothing (trust develop's own build time self check); **Alpha** = `/check verify`; **Beta** = `/check verify` then `/test`; **GA** = adds a fresh model `/check review` then `/document`. A feature built on an unratified decision (an `Assumed` spec) stays flagged, but that never blocks `done`.
- **Pointer line** (`spec <n> · code in <path>`): the spec link added by `/architect`, the code path by `/develop`.
