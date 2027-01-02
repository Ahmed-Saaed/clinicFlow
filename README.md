# ClinicFlow

ClinicFlow is a bilingual (**Arabic RTL** and **English LTR**) administrative operations platform for small private clinics in Egypt. It handles appointment reminders over WhatsApp, live reception desk triage, material stock and supplier price tracking, and insurance pre-approval chasing — with **zero clinical data** stored anywhere in the system.

## Tech Stack

- **Framework**: Next.js 16 (App Router + Route Handlers), React 19, TypeScript (strict mode)
- **Database & ORM**: PostgreSQL 17 (Neon EMEA in cloud, Docker Compose locally), Prisma 6
- **Auth & Background Jobs**: Better Auth (PostgreSQL sessions & rate limits), Inngest (`Africa/Cairo` crons & retries)
- **UI & i18n**: Tailwind CSS 4, `shadcn/ui` (Radix UI), `next-intl` (`/ar` & `/en`), `lucide-react`, `react-hook-form`, Zod 4, `sonner`
- **Observability & Testing**: Pino (redacted JSON logs), Vitest (unit & Postgres integration), Playwright (RTL/LTR E2E)

## Quickstart

```bash
# 1. Install dependencies
pnpm install

# 2. Apply database migrations and seed the fictional demo clinic
pnpm db:migrate
pnpm db:seed

# 3. Start the local dev server
pnpm dev

# 4. Run full quality gate (lint, format check, typecheck, unit tests)
pnpm check

# 5. Run PostgreSQL integration tests and Playwright E2E tests
pnpm test:integration
pnpm test:e2e
```

---

## Architecture Specs & Tradeoffs (How to Read & Use Them)

ClinicFlow documents every load-bearing technical decision as a numbered spec under [`docs/specs/`](docs/specs/) alongside a master tradeoffs summary in [`docs/architecture-tradeoffs.md`](docs/architecture-tradeoffs.md).

### File Structure

- **[`docs/architecture-tradeoffs.md`](docs/architecture-tradeoffs.md)** — One-page study guide summarizing all decisions (`0001`–`0008`), rejected alternatives, accepted tradeoffs, and when to revisit each choice.
- **[`docs/scope/scope.md`](docs/scope/scope.md)** — Living product roadmap (Releases 1–4) showing build order, milestone status, and links to each feature's spec.
- **`docs/specs/NNNN-title/`** — Detailed Architecture Decision Record & build spec for each major feature:
  - `index.md` — **The build contract**: plain-language summary, IDed acceptance criteria (`AC-1`..`AC-N`), data model, API surface, value sourcing, security model, ordered build plan, and `## Consequences` (positive, negative tradeoffs, neutral).
  - `rationale.md` — **The decision record**: problem context, every option considered (with pros and cons), why the chosen option won, and references.
  - `verify.md` — *(When present)* Step-by-step verification record proving the running app meets every acceptance criterion.

### How to Use Them

1. **Studying tradeoffs & preparing for technical interviews**
   - Start with [`docs/architecture-tradeoffs.md`](docs/architecture-tradeoffs.md) to review every major decision side by side.
   - Open a spec's `rationale.md` when you want the deeper *"Why didn't you use Redis / RLS / WebSockets / Clerk / triggers?"* explanation.
   - Check `index.md` → `## Consequences` to review the exact limits and costs accepted for that decision.
2. **Building or extending a feature**
   - Read [`AGENTS.md`](AGENTS.md) for repo-wide coding and security rules.
   - Open the feature's `docs/specs/NNNN-title/index.md` and build directly against its `## Requirements` (`AC-1`..`AC-N`), `## Feature design`, and `## Build plan`.
   - Do not modify behavior that contradicts an accepted invariant without updating or superseding the spec first.
3. **Verifying a shipped feature**
   - Check every `AC-N` in `index.md` and run the scenarios listed under **Critical test scenarios** (and `verify.md` if present).
4. **Recording a new decision**
   - Every new load-bearing decision gets the next sequential folder in `docs/specs/` (for example `0009-.../`) with `index.md` and `rationale.md`, linked from [`docs/scope/scope.md`](docs/scope/scope.md) and summarized in [`docs/architecture-tradeoffs.md`](docs/architecture-tradeoffs.md).

### Current Specs

| # | Spec | Build Contract | Decision & Tradeoffs |
|---|---|---|---|
| 0001 | Stack & architecture | [index.md](docs/specs/0001-stack-and-architecture/index.md) | [rationale.md](docs/specs/0001-stack-and-architecture/rationale.md) |
| 0002 | Core data model | [index.md](docs/specs/0002-core-data-model/index.md) | [rationale.md](docs/specs/0002-core-data-model/rationale.md) |
| 0003 | Design system & UI foundation | [index.md](docs/specs/0003-design-system-and-ui-foundation/index.md) | [rationale.md](docs/specs/0003-design-system-and-ui-foundation/rationale.md) |
| 0004 | Authentication & clinic workspace | [index.md](docs/specs/0004-authentication-and-clinic-workspace/index.md) | [rationale.md](docs/specs/0004-authentication-and-clinic-workspace/rationale.md) |
| 0005 | WhatsApp reminders & webhook loop | [index.md](docs/specs/0005-whatsapp-reminders-and-webhook-loop/index.md) | [rationale.md](docs/specs/0005-whatsapp-reminders-and-webhook-loop/rationale.md) |
| 0006 | Desk screen & reminder measurement | [index.md](docs/specs/0006-desk-screen-and-reminder-measurement/index.md) | [rationale.md](docs/specs/0006-desk-screen-and-reminder-measurement/rationale.md) |
| 0007 | Public landing page & interactive sandbox demo | [index.md](docs/specs/0007-public-landing-page-and-interactive-sandbox-demo/index.md) | [rationale.md](docs/specs/0007-public-landing-page-and-interactive-sandbox-demo/rationale.md) |
| 0008 | Materials, suppliers & stock ledger | [index.md](docs/specs/0008-materials-suppliers-and-stock-ledger/index.md) | [rationale.md](docs/specs/0008-materials-suppliers-and-stock-ledger/rationale.md) |
