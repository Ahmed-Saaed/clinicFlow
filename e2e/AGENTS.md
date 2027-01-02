# End to End Browser Tests (`e2e/`)

## Overview

Playwright browser tests verifying ClinicFlow's rendered Arabic RTL and English LTR user flows against the live Next.js app and PostgreSQL database.

## Key files

| File | Owns |
|---|---|
| `playwright.config.ts` | Playwright runner config (`testDir: "./e2e"`, `pnpm dev` webServer on `127.0.0.1:3000`) |
| `e2e/design-system.spec.ts` | Dev only `/design-system` visual, RTL/LTR, and keyboard focus checks |
| `e2e/auth-workspace.spec.ts` | Sign in, workspace shell, clinic settings, and role guard flows |
| `e2e/appointments.spec.ts` | Manual appointment creation, CSV import deduplication, and RTL/LTR layout checks |
| `e2e/desk-measurement.spec.ts` | Live Desk polling/visibility/stale banner, Reminder Drawer, Measurement Today note, and Owner vs Desk CSV export gating |
| `e2e/public-demo.spec.ts` | Public landing page, Law 151 privacy/terms, one click sandbox launch, and Owner/Desk switcher |
| `e2e/materials-stock.spec.ts` | Materials catalogue, suppliers, append only stock movement ledger, and low stock alerts |
| `e2e/price-observations.spec.ts` | Supplier price observations, zero prior price handling, currency isolation, alert deduplication, and Desk 403 gating |
| `e2e/approvals.spec.ts` | Insurers directory, overdue approval chase list sorting, idempotent daily chase job, rejection reason guard, and bilingual RTL/LTR layout |

## Commands

```bash
pnpm test:e2e
pnpm exec playwright test e2e/desk-measurement.spec.ts
```

## Conventions

- **Serial execution**: Use `test.describe.configure({ mode: "serial" })` for suites that share the seeded demo clinic (`owner.demo@clinicflow.example` / `desk.demo@clinicflow.example`).
- **Rate limit bucket isolation**: Set a randomized `extraHTTPHeaders: { "x-forwarded-for": "198.51.100.<n>" }` per spec file so Better Auth and demo rate limits do not collide across runs.
- **Bilingual RTL/LTR and overflow checks**: Verify both `/en/...` (`lang="en"`, `dir="ltr"`) and `/ar/...` (`lang="ar"`, `dir="rtl"`) at desktop (`1280x800`) and mobile (`375x812`) viewports with `scrollWidth <= clientWidth` and zero `[MISSING:` translation keys.
- **Scoped `afterAll` cleanup**: Clean up only fictional test records created by the spec (matched by test specific E.164 phone numbers inside `isDemo: true`) in strict FK order (`messageEvent` -> `reminder` -> `appointment` -> `patientConsent` -> `patient`).

## Gotchas

- **Remote Neon latency**: Against a remote Neon database, authenticated API mutations (`POST .../resend`, `PATCH /api/appointments/...`) can take 2 to 8 seconds locally. Always wait on `page.waitForResponse(...)` or element visibility rather than short fixed `waitForTimeout` delays.

_Drafted by /audit from the repo, worth a quick human pass. Edit freely: once a line stops matching this draft, later runs treat it as curated and will flag rather than overwrite it._
