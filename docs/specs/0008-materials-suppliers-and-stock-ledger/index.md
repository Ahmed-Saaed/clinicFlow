# 0008. Materials, suppliers and stock ledger

**Date**: 2027-01-02
**Status**: In Progress

## Summary

ClinicFlow will add a bilingual Materials, Suppliers and Stock Ledger module on top of the existing database schema, permission catalog, and Inngest background runner, with zero new database migrations or external services. Every stock change appends an immutable movement row inside a row locked PostgreSQL transaction that atomically updates the projected on hand total, enforces the clinic negative stock rule, and manages deduplicated low stock alerts. Two scheduled Inngest jobs run daily in Cairo time to verify zero drift between movements and projected totals, issue a single daily below threshold digest, and escalate unacknowledged alerts once after 7 days.

## Requirements

**User stories**:
- As a clinic owner or authorized staff member, I want to manage the clinic material catalogue and supplier directory (and archive items with history instead of deleting them) so that our stock and future supplier prices stay clean and auditable.
- As an authorized staff member, I want to record every stock addition, usage, waste, or count correction with a mandatory reason so that no one can silently overwrite quantities.
- As a clinic owner, I want the system to block negative stock unless I explicitly enable it in clinic settings, and to flag any allowed negative movement clearly so that stock discrepancies are never hidden.
- As a clinic owner and authorized desk staff member, I want deduplicated in app low stock alerts when stock crosses below threshold, a daily digest for items still below threshold, and a one time escalation if an alert stays unacknowledged for 7 days.
- As a clinic owner, I want a nightly automated check confirming that every material on hand total matches the sum of its stock movements so that I can trust the numbers on screen.

**Acceptance criteria**:
- **AC-1**: `GET /api/materials`, `POST /api/materials`, `GET /api/materials/[materialId]`, `PATCH /api/materials/[materialId]`, `DELETE /api/materials/[materialId]`, `POST /api/materials/[materialId]/archive`, and `POST /api/materials/[materialId]/restore` manage clinic scoped materials via `getTenantDb(ctx)`. Creating or updating requires `name` (trimmed, 1 to 120 chars) and `unit` (`PIECE`, `BOX`, `ML`, `G`), optional `category` (max 80 chars), and optional non negative integer `lowStockThreshold` (nullable, falling back to `Clinic.defaultLowStockThreshold`). Active material names are unique per clinic (`409` on duplicate active name). `GET /api/materials` supports `q`, `category`, `lowStockOnly`, `includeArchived` (default `false`), and pagination (`page` default `1`, `pageSize` default `25`, max `100`), returning each item with `effectiveThreshold`, `isLowStock` (`onHandQuantity < effectiveThreshold`), and `openAlertCount`. Deleting a material that has any `StockMovement`, `MaterialPriceObservation`, or `MaterialPriceAlertRule` is refused with `409 Conflict` (`code: "MATERIAL_HAS_HISTORY"`) advising archiving instead; archiving sets `archivedAt = nowUtc()`, resolves any `OPEN` `LOW_STOCK` notifications for that material, and writes an `AuditLog` entry (`material.archived`).
- **AC-2**: `GET /api/suppliers`, `POST /api/suppliers`, `GET /api/suppliers/[supplierId]`, `PATCH /api/suppliers/[supplierId]`, `DELETE /api/suppliers/[supplierId]`, `POST /api/suppliers/[supplierId]/archive`, and `POST /api/suppliers/[supplierId]/restore` manage clinic scoped suppliers via `getTenantDb(ctx)`. Creating or updating requires `name` (trimmed, 1 to 120 chars), optional `phone` (normalized via `normalizePhoneE164`, stored as `phoneE164`), and optional `notes` (max 500 chars). Active supplier names are unique per clinic (`409` on duplicate active name). `GET /api/suppliers` supports `q`, `includeArchived` (default `false`), and pagination (`page` default `1`, `pageSize` default `25`, max `100`). Deleting a supplier with any `MaterialPriceObservation` is refused with `409 Conflict` (`code: "SUPPLIER_HAS_HISTORY"`) advising archiving instead. Supplier names and phone numbers are never written to Pino logs or `AuditLog.metadata`.
- **AC-3**: Stock quantities are mutated exclusively through `POST /api/materials/[materialId]/movements` (no endpoint accepts a direct `onHandQuantity` overwrite). Each movement validates `movementType` (`PURCHASE_IN` requires `quantityDelta > 0`; `USE_OUT` and `WASTE` require `quantityDelta < 0`; `COUNT_CORRECTION` requires `quantityDelta !== 0`) and a non empty trimmed `reason` (1 to 300 chars). Inside a single PostgreSQL transaction, the service locks the `Material` row (`SELECT ... FOR UPDATE`), rejects archived materials (`409`), computes `nextOnHand = onHandQuantity + quantityDelta`, refuses `nextOnHand < 0` with `422 ValidationError` (`code: "NEGATIVE_STOCK_NOT_ALLOWED"`) when `Clinic.allowNegativeStock === false`, inserts the append only `StockMovement` with `resultingOnHand = nextOnHand`, `negativeStockFlag = nextOnHand < 0`, `actorUserId = ctx.userId`, and server assigned `occurredAt = nowUtc()`, updates `Material.onHandQuantity = nextOnHand`, and writes a zero PII `AuditLog` entry (`stock.movement_recorded`). `GET /api/materials/[materialId]/movements` returns paginated ledger history ordered newest first (`occurredAt desc, id desc`, `pageSize` default `25`, max `100`) including actor `displayName`.
- **AC-4**: Inside the same movement transaction (and when `PATCH /api/materials/[materialId]` raises or lowers `lowStockThreshold`), the service evaluates `effectiveThreshold = material.lowStockThreshold ?? clinic.defaultLowStockThreshold`. When stock strictly crosses below threshold (`prevOnHand >= effectiveThreshold && nextOnHand < effectiveThreshold`), it raises at most one `OPEN` `LOW_STOCK` notification per eligible active recipient (`OWNER`, `OPERATOR`, or active `DESK` member with `materials.read` and `notifications.read`), enforced both by crossing detection and PostgreSQL partial unique index `notifications_open_low_stock_key` (`dedupeKey = "low-stock:<materialId>:<triggerId>:<recipientUserId>"`). Crossing below twice or consuming more stock while already below threshold creates zero duplicate alerts. When stock recovers to `nextOnHand >= effectiveThreshold`, any `OPEN` `LOW_STOCK` notifications for that material are atomically updated to `status = RESOLVED`.
- **AC-5**: `GET /api/notifications` returns paginated clinic scoped notifications for the signed in user (`status` filter, `type` filter, `page` default `1`, `pageSize` default `25`, max `100`, plus `unreadCount` and `openLowStockCount`). `POST /api/notifications/[notificationId]/read` marks the user's notification read (`readAt = nowUtc()`). `POST /api/notifications/[notificationId]/acknowledge` (requiring `materials.alerts.manage` or `notifications.manage`) atomically acknowledges all `OPEN` `LOW_STOCK` notifications for that `(clinicId, relatedEntityType, relatedEntityId)` (setting `status = ACKNOWLEDGED`, `acknowledgedAt = nowUtc()`, `acknowledgedByUserId = ctx.userId`) and writes one `AuditLog` entry (`notification.acknowledged`); re acknowledging an already acknowledged alert returns `200` idempotently with zero extra audit rows. Once a material's low stock alert is acknowledged, further consumption while below threshold raises no new alert until stock rises to `>= effectiveThreshold` and crosses below again.
- **AC-6**: An Inngest daily Cairo job (`low-stock-escalation-and-digest`, `TZ=Africa/Cairo 0 8 * * *`) performs two idempotent steps: (a) finds materials with `OPEN` `LOW_STOCK` notifications (`relatedEntityType = "material"`) where `createdAt <= nowUtc() - 7 days` and `escalatedAt IS NULL`, atomically stamps `escalatedAt = nowUtc()` on those open rows, and creates one `LOW_STOCK_ESCALATION` notification per active `OWNER` and `OPERATOR` (`dedupeKey = "low-stock-escalation:<materialId>:<anchorNotificationId>:<recipientUserId>"`) so escalation fires once and only once; and (b) for each clinic with active materials currently below `effectiveThreshold`, resolves any prior open `clinic_stock_digest` notification for each eligible recipient and creates one daily digest notification (`relatedEntityType = "clinic_stock_digest"`, `dedupeKey = "low-stock-digest:<dateCairo>:<recipientUserId>"`) listing below threshold material IDs and counts. Both steps are exposed as testable service functions.
- **AC-7**: An Inngest nightly Cairo job (`stock-projection-drift-check`, `TZ=Africa/Cairo 0 3 * * *`) executes `runStockProjectionDriftCheck()` comparing `materials.on_hand_quantity` against `COALESCE(SUM(stock_movements.quantity_delta), 0)` across all clinics (or a single clinic in tests). When all materials match, it logs a structured zero drift summary (`checkedMaterials`, `driftCount: 0`); if any drift is detected, it logs a structured error with IDs and numeric delta only (zero material names) and writes an `AuditLog` entry (`stock.projection_drift_detected`, `actorSource = JOB`) without silently altering ledger rows. Verified against a 100 movement integration fixture with zero drift.
- **AC-8**: The `/[locale]/materials` workspace screen (linked from `WorkspaceShell` sidebar for staff with `materials.read`) provides bilingual Arabic RTL and English LTR views using `design.md` tokens and logical CSS: (a) Stock and Catalogue table with search, category and low stock filters, archived toggle, low stock and negative stock badges, create/edit/archive actions (gated on `materials.write`), and a logical end side Material Detail Drawer showing the append only movement ledger and Record Movement form; (b) Suppliers tab with create/edit/archive actions (gated on `materials.write`) and `<BidiIsolate>` phone display; (c) Low Stock Alerts tab and a header notification bell in `WorkspaceShell` (for users with `notifications.read`) allowing read and acknowledge actions; and (d) Clinic Stock Settings controls (`allowNegativeStock` toggle and `defaultLowStockThreshold` input) surfaced in `/[locale]/settings` for Owners (`clinic.settings.write`). All endpoints enforce Spec `0004` server permissions and `getTenantDb(ctx)` tenant isolation, and `messages/ar.json` and `messages/en.json` maintain exact key parity.

## Decision

**Chosen option**: Option 1: Row locked atomic movement projection with threshold crossing state machine and scheduled Cairo Inngest jobs.

Record every stock change inside a `SELECT ... FOR UPDATE` PostgreSQL transaction on `Material` that appends the immutable `StockMovement`, updates `Material.onHandQuantity`, and evaluates threshold crossings and deduplicated `Notification` updates atomically, backed by two scheduled Cairo Inngest jobs for nightly drift assertion, daily below threshold digests, and one time 7 day escalations, with zero schema migrations or new infrastructure.

**Implementation skills**: `prisma-client-api` (`prisma/skills`, `.agents/skills/prisma-client-api/`) · `shadcn` (`shadcn-ui/ui`, `.agents/skills/shadcn/`) · `next-intl-app-router` (`liuchiawei/agent-skills`, `.agents/skills/next-intl-app-router/`) · `react-hook-form` (`pproenca/dot-skills`, `.agents/skills/react-hook-form/`) · `ask-sonner` (`emilkowalski/skills`, `.agents/skills/ask-sonner/`) · `vercel-react-best-practices` (`vercel-labs/agent-skills`, `.agents/skills/vercel-react-best-practices/`) · `vercel-composition-patterns` (`vercel-labs/agent-skills`, `.agents/skills/vercel-composition-patterns/`) · `web-design-guidelines` (`vercel-labs/agent-skills`, `.agents/skills/web-design-guidelines/`) · `vitest` (`antfu/skills`, `.agents/skills/vitest/`)

## Rationale

Reasoning and options: see [rationale.md](rationale.md).

## Feature design

**Data model sketch**:
Reuses the existing Spec `0002` Prisma schema with **zero new database migrations**:
- `Clinic` (read/update via existing settings endpoint): `id`, `allowNegativeStock` (`Boolean`, default `false`), `defaultLowStockThreshold` (`Int`, default `5`, `CHECK >= 0`), `timezone` (`Africa/Cairo`).
- `Material` (CRUD + archive + projected balance): `id`, `clinicId`, `name`, `category` (nullable), `unit` (`PIECE | BOX | ML | G`), `lowStockThreshold` (nullable `Int`, `CHECK IS NULL OR >= 0`), `onHandQuantity` (`Int`, default `0`), `archivedAt` (nullable `TIMESTAMPTZ(3)`), `createdAt`, `updatedAt`. Partial unique index `materials_clinic_active_name_key` on `(clinic_id, name) WHERE archived_at IS NULL`. Composite FK `RESTRICT` from `stock_movements`, `material_price_observations`, and `material_price_alert_rules`.
- `Supplier` (CRUD + archive): `id`, `clinicId`, `name`, `phoneE164` (nullable), `notes` (nullable), `archivedAt` (nullable `TIMESTAMPTZ(3)`), `createdAt`, `updatedAt`. Partial unique index `suppliers_clinic_active_name_key` on `(clinic_id, name) WHERE archived_at IS NULL`. Composite FK `RESTRICT` from `material_price_observations`.
- `StockMovement` (append only): `id`, `clinicId`, `materialId`, `movementType` (`PURCHASE_IN | USE_OUT | COUNT_CORRECTION | WASTE`), `quantityDelta` (`Int`, `CHECK <> 0`), `resultingOnHand` (`Int`), `negativeStockFlag` (`Boolean`, default `false`), `reason` (`String`, `CHECK length(trim(reason)) > 0`), `actorUserId`, `occurredAt` (`TIMESTAMPTZ(3)`), `createdAt`. Index `(clinic_id, material_id, occurred_at)`.
- `Notification` (create + read/acknowledge/resolve/escalate): `id`, `clinicId`, `recipientUserId`, `type` (`LOW_STOCK | LOW_STOCK_ESCALATION | ...`), `title`, `payload` (`Json`), `relatedEntityType` (`"material"` or `"clinic_stock_digest"`), `relatedEntityId`, `dedupeKey`, `status` (`OPEN | ACKNOWLEDGED | RESOLVED`), `escalatedAt` (nullable), `readAt` (nullable), `acknowledgedAt` (nullable), `acknowledgedByUserId` (nullable), `createdAt`. Unique `(clinic_id, dedupe_key)` and partial unique index `notifications_open_low_stock_key` on `(clinic_id, related_entity_id, recipient_user_id) WHERE type = 'LOW_STOCK' AND status = 'OPEN'`.
- `AuditLog` (append only): records `material.created`, `material.updated`, `material.archived`, `material.restored`, `material.deleted`, `supplier.created`, `supplier.updated`, `supplier.archived`, `supplier.restored`, `supplier.deleted`, `stock.movement_recorded`, `notification.acknowledged`, `notification.low_stock_escalated`, and `stock.projection_drift_detected` with zero raw PII or supplier phone/notes in `metadata`.

**State transitions**:
- **Material / Supplier lifecycle**:
  - `active` (`archivedAt = null`) → `archived` (`archivedAt = nowUtc()`): resolves open `LOW_STOCK` notifications for materials; blocks new stock movements (`409`).
  - `archived` → `active` (`archivedAt = null`): allowed only if no other active record in the clinic shares the same `name` (`409`).
  - `active` or `archived` → hard deleted: allowed ONLY when zero related `StockMovement`, `MaterialPriceObservation`, and `MaterialPriceAlertRule` rows exist; otherwise refused with `409 Conflict`.
- **Low stock alert lifecycle (per material)**:
  - Healthy (`onHand >= effectiveThreshold`) → Below threshold (`onHand < effectiveThreshold`): creates one `OPEN` `LOW_STOCK` notification per eligible recipient.
  - Below threshold + `OPEN` → more consumption: no new notification (deduped by crossing check and `notifications_open_low_stock_key`).
  - Below threshold + `OPEN` → staff acknowledges: all `OPEN` `LOW_STOCK` rows for that material become `ACKNOWLEDGED`; further consumption while below threshold creates no new notification.
  - Below threshold + `OPEN` for `>= 7 days` with `escalatedAt IS NULL` → daily Cairo job stamps `escalatedAt = nowUtc()` and creates one `LOW_STOCK_ESCALATION` notification per active `OWNER`/`OPERATOR`.
  - Below threshold (`OPEN` or `ACKNOWLEDGED`) → stock recovers (`onHand >= effectiveThreshold`): all `OPEN` `LOW_STOCK` rows for that material become `RESOLVED`; a subsequent crossing below threshold starts a fresh alert cycle.

**API surface**:
| Endpoint | Method | Key inputs | Key outputs | Auth | Key errors |
|---|---|---|---|---|---|
| `/api/materials` | `GET` | Query: `q`, `category`, `lowStockOnly`, `includeArchived` (default `false`), `page` (`1`), `pageSize` (`25`, max `100`) | `{ items, categories, clinicDefaultThreshold, allowNegativeStock, pagination }` (`Cache-Control: no-store`) | Session + `materials.read` | `401`, `403`, `422` |
| `/api/materials` | `POST` | `{ name, unit, category?, lowStockThreshold? }` | Created `MaterialDto` (`201`) | Session + `materials.write` | `401`, `403`, `409` duplicate active name, `422` |
| `/api/materials/[materialId]` | `GET` | Path: `materialId` (UUID) | `MaterialDto` with `effectiveThreshold`, `isLowStock`, `openAlertCount`, `hasHistory` | Session + `materials.read` | `401`, `403`, `404`, `422` |
| `/api/materials/[materialId]` | `PATCH` | `{ name?, unit?, category?, lowStockThreshold? }` (never `onHandQuantity`) | Updated `MaterialDto` | Session + `materials.write` | `401`, `403`, `404`, `409`, `422` |
| `/api/materials/[materialId]` | `DELETE` | Path: `materialId` (UUID) | `{ deleted: true, id }` (`200`) | Session + `materials.write` | `401`, `403`, `404`, `409` `MATERIAL_HAS_HISTORY` |
| `/api/materials/[materialId]/archive` | `POST` | Path: `materialId` (UUID) | Updated `MaterialDto` (`archivedAt` set) | Session + `materials.write` | `401`, `403`, `404` |
| `/api/materials/[materialId]/restore` | `POST` | Path: `materialId` (UUID) | Updated `MaterialDto` (`archivedAt: null`) | Session + `materials.write` | `401`, `403`, `404`, `409` duplicate active name |
| `/api/materials/[materialId]/movements` | `GET` | Query: `page` (`1`), `pageSize` (`25`, max `100`) | `{ material, items, pagination }` (`Cache-Control: no-store`) | Session + `materials.read` | `401`, `403`, `404`, `422` |
| `/api/materials/[materialId]/movements` | `POST` | `{ movementType, quantityDelta, reason }` | `{ movement, material, lowStockAlertCreated }` (`201`) | Session + `materials.write` | `401`, `403`, `404`, `409` archived material, `422` wrong sign or `NEGATIVE_STOCK_NOT_ALLOWED` |
| `/api/suppliers` | `GET` | Query: `q`, `includeArchived` (`false`), `page` (`1`), `pageSize` (`25`, max `100`) | `{ items, pagination }` (`Cache-Control: no-store`) | Session + `materials.read` | `401`, `403`, `422` |
| `/api/suppliers` | `POST` | `{ name, phone?, notes? }` | Created `SupplierDto` (`201`) | Session + `materials.write` | `401`, `403`, `409` duplicate active name, `422` invalid phone |
| `/api/suppliers/[supplierId]` | `GET`, `PATCH`, `DELETE` | Path: `supplierId` (UUID); `PATCH`: `{ name?, phone?, notes? }` | `SupplierDto` or `{ deleted: true, id }` | Session + `materials.read` (`GET`) / `materials.write` (`PATCH`, `DELETE`) | `401`, `403`, `404`, `409` `SUPPLIER_HAS_HISTORY` or duplicate name, `422` |
| `/api/suppliers/[supplierId]/archive` | `POST` | Path: `supplierId` (UUID) | Updated `SupplierDto` | Session + `materials.write` | `401`, `403`, `404` |
| `/api/suppliers/[supplierId]/restore` | `POST` | Path: `supplierId` (UUID) | Updated `SupplierDto` | Session + `materials.write` | `401`, `403`, `404`, `409` duplicate active name |
| `/api/notifications` | `GET` | Query: `status?`, `type?`, `page` (`1`), `pageSize` (`25`, max `100`) | `{ items, unreadCount, openLowStockCount, pagination }` (`Cache-Control: no-store`) | Session + `notifications.read` | `401`, `403`, `422` |
| `/api/notifications/[notificationId]/read` | `POST` | Path: `notificationId` (UUID) | Updated `NotificationDto` (`200`) | Session + `notifications.read` (own notification only) | `401`, `403`, `404` |
| `/api/notifications/[notificationId]/acknowledge` | `POST` | Path: `notificationId` (UUID) | `{ id, status: "ACKNOWLEDGED", acknowledgedAt, acknowledgedByUserId, acknowledgedCount }` (`200`) | Session + (`materials.alerts.manage` or `notifications.manage`) | `401`, `403`, `404`, `409` already resolved |

**Value sourcing**:
| Action | Value produced / displayed | Source |
|---|---|---|
| All API routes | Clinic tenant boundary (`clinicId`) and actor (`actorUserId`) | Verified server session `AuthContext` (`ctx.clinicId`, `ctx.userId`, Spec `0004`) |
| Material list and detail | `effectiveThreshold` and `isLowStock` | `Material.lowStockThreshold ?? Clinic.defaultLowStockThreshold`; `isLowStock = Material.onHandQuantity < effectiveThreshold` |
| Stock movement write | `quantityDelta` sign validation | Input `movementType` + `quantityDelta` validated by Zod (`PURCHASE_IN > 0`, `USE_OUT < 0`, `WASTE < 0`, `COUNT_CORRECTION !== 0`) |
| Stock movement write | `resultingOnHand` and `negativeStockFlag` | Derived inside `SELECT ... FOR UPDATE` transaction from locked `Material.onHandQuantity + quantityDelta`; `Clinic.allowNegativeStock` governs whether `< 0` is permitted or rejected (`422`) |
| Stock movement write | `occurredAt` timestamp | Server UTC clock (`nowUtc()`), rendered in `Africa/Cairo` via `<CairoTime />` (`src/lib/format/time.ts`) |
| Low stock alert creation | Eligible recipient list | Active `ClinicMembership` rows in `clinicId` whose effective permissions (Spec `0004` `resolveEffectivePermissions`) include `notifications.read` AND (`role IN ('OWNER', 'OPERATOR')` OR explicit `materials.read`) |
| Low stock alert creation | `dedupeKey` | `"low-stock:" + materialId + ":" + triggerId + ":" + recipientUserId` (where `triggerId` is `movement.id` or `"threshold-" + timestampMs`) |
| 7 day escalation job | Escalation cutoff and recipients | `nowUtc() - 7 * 24 * 60 * 60 * 1000` compared to `Notification.createdAt` where `type = 'LOW_STOCK'`, `relatedEntityType = 'material'`, `status = 'OPEN'`, `escalatedAt IS NULL`; recipients are active `OWNER` and `OPERATOR` memberships |
| Daily digest job | Cairo calendar date (`dateCairo`) | `getTodayCairoDateString()` from `src/server/lib/time.ts`, used in `dedupeKey = "low-stock-digest:" + dateCairo + ":" + recipientUserId` |
| Nightly drift check | Expected on hand per material | `COALESCE(SUM(stock_movements.quantity_delta), 0)` grouped by `(clinic_id, material_id)` compared against `materials.on_hand_quantity` |
| Supplier create/update | `phoneE164` | Input `phone` normalized via `normalizePhoneE164` (`src/server/lib/phone.ts`), formatted in UI via `formatPhoneForDisplay` inside `<BidiIsolate>` |
| Demo sandbox seeding | Baseline materials, suppliers, and movements | `prisma/seed.ts` and `src/server/services/demo.service.ts` seeded with fictional clinic consumables so visitors can inspect Materials and Stock Ledger in Demo mode |

**Key invariants**:
- `Material.onHandQuantity` is never modified directly by any user input; it changes only inside the row locked `recordStockMovement` transaction alongside an immutable `StockMovement` row.
- For every material in every clinic, `Material.onHandQuantity === SUM(StockMovement.quantityDelta)` at all times, asserted nightly by `runStockProjectionDriftCheck()`.
- `StockMovement.quantityDelta` is non zero and sign consistent with `movementType`, and `StockMovement.reason` is non empty (enforced by Zod and PostgreSQL `CHECK` constraints).
- When `Clinic.allowNegativeStock === false`, no movement can commit with `resultingOnHand < 0`.
- No material with movements, price observations, or price alert rules, and no supplier with price observations, can be hard deleted (`409` plus PostgreSQL `ON DELETE RESTRICT`).
- At most one `OPEN` `LOW_STOCK` notification exists per `(clinicId, materialId, recipientUserId)` (enforced by crossing detection and `notifications_open_low_stock_key`).
- An unacknowledged `LOW_STOCK` alert escalates at most once after 7 days (`escalatedAt` stamp + unique `dedupeKey`).
- Every clinic query runs through `getTenantDb(ctx)` (except cross clinic Inngest system jobs which group strictly by `clinic_id` via `getSystemDb()`).

**Security model**:
- All endpoints require a verified Better Auth session (`withApiAuth`) deriving `clinicId` solely from `AuthContext`.
- Permission enforcement (Spec `0004` `src/server/auth/permissions.ts`):
  - `materials.read`: view materials, stock movements, and suppliers (`OWNER` and `OPERATOR` by default; off by default for `DESK` until explicitly granted by Owner).
  - `materials.write`: create, edit, archive, restore, or delete materials/suppliers and record stock movements (`OWNER` and `OPERATOR` by default; explicitly grantable to `DESK`).
  - `notifications.read`: view own notifications and mark them read (`OWNER`, `OPERATOR`, and `DESK` by default).
  - `materials.alerts.manage` or `notifications.manage`: acknowledge low stock alerts at the material level (`OWNER` and `OPERATOR` by default; explicitly grantable to `DESK`).
  - `clinic.settings.write`: update `allowNegativeStock` and `defaultLowStockThreshold` (`OWNER` and `OPERATOR` only).
- Privacy: supplier phone numbers, supplier notes, and material names are never placed in Pino logs or `AuditLog.metadata` (log only entity IDs, movement types, numeric deltas, and counts).
- Demo mode: visitors in the fictional demo clinic can exercise materials, suppliers, stock movements, and alerts safely; the nightly demo reset wipes and re seeds demo clinic records automatically.

**Configuration required**:
None. Reuses existing PostgreSQL (`DATABASE_URL`, `DIRECT_URL`), Better Auth, and Inngest (`INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY`) configuration.

**Critical test scenarios**:
- Happy path: creating a material, recording `PURCHASE_IN` (+10) and `USE_OUT` (-7) writes two immutable `StockMovement` rows, updates `onHandQuantity` to `3`, raises one `LOW_STOCK` alert per eligible recipient when crossing threshold `5`, and displays accurately in the ledger, verifies **AC-1**, **AC-3**, **AC-4**.
- Negative stock guard: `USE_OUT` of `-5` against `onHandQuantity = 3` returns `422` (`NEGATIVE_STOCK_NOT_ALLOWED`) when `allowNegativeStock = false`, and succeeds with `resultingOnHand = -2` and `negativeStockFlag = true` when `allowNegativeStock = true`, verifies **AC-3**.
- Concurrency: two concurrent `USE_OUT` requests against `onHandQuantity = 4` (each `-3`, `allowNegativeStock = false`) serialize on `SELECT ... FOR UPDATE` so one commits (`onHand = 1`) and the second fails with `422` with zero drift, verifies **AC-3**.
- Delete vs archive: `DELETE /api/materials/[id]` on a material with a movement returns `409` (`MATERIAL_HAS_HISTORY`); `POST .../archive` sets `archivedAt`, resolves open alerts, and blocks subsequent movements with `409`, verifies **AC-1**.
- Alert deduplication and recovery: crossing below threshold twice produces one open alert; acknowledging closes it and further `USE_OUT` creates no new alert; `PURCHASE_IN` back to `>= effectiveThreshold` resolves open alerts and a later crossing creates a new alert, verifies **AC-4**, **AC-5**.
- One time 7 day escalation and daily digest: running the daily Cairo job twice on an 8 day old unacknowledged `LOW_STOCK` alert stamps `escalatedAt`, creates exactly one `LOW_STOCK_ESCALATION` per Owner/Operator, and creates at most one daily digest per recipient per Cairo date, verifies **AC-6**.
- Nightly projection drift check: running `runStockProjectionDriftCheck()` on a 100 movement fixture reports `driftCount = 0`, and detects a simulated manual DB discrepancy by logging an error and writing `stock.projection_drift_detected`, verifies **AC-7**.
- Auth and tenant isolation: a `DESK` user without `materials.read` receives `403` on `/api/materials` and `/api/suppliers`; a user from Clinic A receives `404` when attempting to read or record movements against Clinic B's material, verifies **AC-1**, **AC-2**, **AC-3**, **AC-8**.

## Build plan

Ordered for ClinicFlow's **Skateboard** approach (working vertical slice of catalogue + append only ledger + alerts first, then scheduled integrity/escalation jobs, then full bilingual UI and verification):

1. Build `src/server/services/material.service.ts` and `src/server/services/supplier.service.ts` (Zod schemas, active name conflict checks, `409` history guarded delete, archive/restore with open alert resolution, `normalizePhoneE164`, and zero PII `AuditLog` entries) plus Route Handlers under `src/app/api/materials/` and `src/app/api/suppliers/`, satisfies **AC-1**, **AC-2**.
2. Build `src/server/services/stock-ledger.service.ts` (row locked `SELECT ... FOR UPDATE` atomic movement transaction, sign validation, `allowNegativeStock` guard, `negativeStockFlag`, threshold crossing detection, deduplicated `LOW_STOCK` alert creation, and auto resolution on recovery) plus `GET`/`POST /api/materials/[materialId]/movements`, satisfies **AC-3**, **AC-4**.
3. Build `src/server/services/notification.service.ts` and Route Handlers under `src/app/api/notifications/` (`GET /api/notifications`, `POST .../read`, material level atomic `POST .../acknowledge` with idempotent re acknowledge), satisfies **AC-5**.
4. Build scheduled Inngest functions `src/server/inngest/functions/stock-jobs.ts` (`stock-projection-drift-check` at `03:00` Cairo and `low-stock-escalation-and-digest` at `08:00` Cairo) with exported testable service functions, register them in `src/app/api/inngest/route.ts`, and add fictional materials/suppliers/movements to `prisma/seed.ts` and `src/server/services/demo.service.ts`, satisfies **AC-6**, **AC-7**.
5. Build the bilingual `/[locale]/materials` screen (Stock and Catalogue tab, Material Detail Drawer with movement ledger and Record Movement form, Suppliers tab, Low Stock Alerts tab), wire the Materials nav item and Notifications bell into `WorkspaceShell`, expose `allowNegativeStock` and `defaultLowStockThreshold` in `/[locale]/settings`, and add full `messages/ar.json` and `messages/en.json` parity plus Vitest integration and Playwright RTL/LTR tests, satisfies **AC-8** (and verifies **AC-1** through **AC-7**).

## Consequences

**Positive**:
- Zero new database migrations or external infrastructure; ships directly on Spec `0002` tables and Spec `0005` Inngest setup.
- Row level locking (`SELECT ... FOR UPDATE`) prevents race conditions, negative stock bypasses, and projection drift under concurrent clinic usage.
- Material level alert acknowledgement and strict crossing detection prevent alert fatigue while guaranteeing a 7 day safety net for owners.

**Negative / tradeoffs**:
- Row locking serializes concurrent movements for the same material (negligible for small private clinics, but high frequency warehouse scans would contend on a hot SKU).
- Server assigned `occurredAt = nowUtc()` prevents staff from backdating stock movements to an earlier day; late entries must note the actual date in `reason`.
- Daily digests and 7 day escalations depend on the Inngest cron runner staying healthy (mitigated by Inngest retries and zero drift nightly checks).

**Neutral**:
- Feature 11 (Supplier price observations and alerts) will plug directly into the `Material`, `Supplier`, and `Notification` services and UI tabs established here without reworking navigation or permissions.

## Follow-up

- [ ] When building Feature 11 (Supplier price observations and alerts), add a "Price History" tab inside the Material Detail Drawer and reuse `src/server/services/notification.service.ts` for `PRICE_CHANGE` alerts.
