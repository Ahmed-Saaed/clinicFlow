# Verify: Materials, suppliers and stock ledger · spec 0008 · updated 2027-01-02
_Steps derived from spec 0008 acceptance criteria and value sourcing table. `/check verify` runs these; `/test` locks the durable ones._

## UI / manual
- [x] Sign in as Owner in `/en/materials` and `/ar/materials` → confirm sidebar shows Stock & Suppliers, page renders cleanly in both LTR and RTL with zero horizontal overflow, and KPI counts plus table values align with `tabular-nums` → AC-8
- [x] Create a material with blank threshold → confirm `effectiveThreshold` inherits `Clinic.defaultLowStockThreshold` and initial `onHandQuantity` is `0`; try creating a duplicate active name → expect `409` conflict toast → AC-1
- [x] Open the Stock Ledger Drawer on the new material and record `PURCHASE_IN` (`+10`) then `USE_OUT` (`-7`, reason required) → confirm two immutable movement rows appear newest first with Cairo timestamp (`<CairoTime>`) and actor display name, `onHandQuantity` updates to `3`, and a low stock badge plus one open alert appear → AC-3, AC-4, AC-8
- [x] With `allowNegativeStock = false`, try recording `USE_OUT` of `-5` against on hand `3` → expect `422` (`NEGATIVE_STOCK_NOT_ALLOWED`) error inline in the drawer → AC-3
- [x] Open `/en/settings` as Owner, enable `allowNegativeStock` and save, then return to `/en/materials` and record `USE_OUT` of `-5` → confirm resulting on hand is `-2` and the movement row displays the Negative stock badge → AC-3, AC-8
- [x] Open the header notification bell or Low Stock Alerts tab, mark the alert read, then click Acknowledge → confirm status updates to Acknowledged and further consumption while below threshold creates no new alert until stock recovers to `>= effectiveThreshold` and crosses below again → AC-4, AC-5, AC-8
- [x] Try deleting a material that has movements → confirm hard delete is hidden or refused with `409` (`MATERIAL_HAS_HISTORY`); archive the material instead → confirm open low stock alerts resolve and new movements are refused (`409`) until restored → AC-1
- [x] Open the Suppliers tab, create a supplier with an Egyptian mobile number (`01001234567`) → confirm phone saves as E.164 and displays cleanly inside `<BidiIsolate>` in both Arabic RTL and English LTR; archive and restore the supplier → AC-2, AC-8
- [x] Switch to Desk role in the interactive Demo sandbox from `/en/materials` → confirm redirect to `/desk` with no `403` error wall, and confirm direct `GET /api/materials` as Desk returns `403` → AC-1, AC-8

## Commands
- [x] `pnpm typecheck` → exits with code `0` and zero TypeScript errors → AC-1, AC-2, AC-3, AC-4, AC-5, AC-6, AC-7, AC-8
- [x] `pnpm lint` → exits with code `0` and zero ESLint errors → AC-8
- [x] `pnpm test` → all unit tests pass including `src/i18n/__tests__/messages.test.ts` key parity between `messages/ar.json` and `messages/en.json` → AC-8
- [x] `pnpm vitest run --config vitest.integration.config.ts src/server/services/__tests__/materials-stock.integration.test.ts` → all 5 PostgreSQL integration tests pass covering CRUD, active uniqueness, zero PII audit logs, cross clinic `404` isolation, row locked concurrent `USE_OUT` serialization, negative stock guard, threshold crossing and idempotent acknowledge, one time 7 day escalation, idempotent daily Cairo digest, and 100 movement zero drift plus simulated drift detection → AC-1, AC-2, AC-3, AC-4, AC-5, AC-6, AC-7
- [x] `pnpm build` → Next.js production build completes with zero errors and registers `/[locale]/materials`, `/api/materials/*`, `/api/suppliers/*`, `/api/notifications/*`, and `/api/inngest` → AC-1, AC-2, AC-3, AC-5, AC-6, AC-7, AC-8

## Acceptance-criteria coverage
- AC-1 covered by material CRUD, uniqueness, history delete guard, archive/restore, and integration tests
- AC-2 covered by supplier CRUD, E.164 phone normalization, zero PII audit logs, and Suppliers tab
- AC-3 covered by row locked `SELECT ... FOR UPDATE` movement ledger, negative stock guard, concurrency test, and Ledger Drawer
- AC-4 covered by threshold crossing alert creation, deduplication, and recovery auto resolution
- AC-5 covered by notifications inbox, mark read, idempotent material level acknowledge, and header bell
- AC-6 covered by `low-stock-escalation-and-digest` daily Cairo job and integration tests
- AC-7 covered by `stock-projection-drift-check` nightly Cairo job, 100 movement fixture, and simulated drift detection
- AC-8 covered by `/[locale]/materials` bilingual RTL/LTR workspace, header notification bell, settings controls, and i18n parity test
