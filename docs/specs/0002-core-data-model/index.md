# 0002. Define the core multi tenant data model

**Date**: 2026-12-31
**Status**: In Progress

## Summary

ClinicFlow will define its full operational database schema in one baseline Prisma migration covering all four planned releases (clinics and staff, patients and consent, appointments and WhatsApp reminders, materials and price tracking, and insurance pre approval chasing) while omitting deferred modules. Every clinic owned table carries `clinic_id` enforced by both a strict scoped Prisma client wrapper and composite PostgreSQL foreign keys, money uses integer EGP minor units (piasters), timestamps use UTC, and no clinical field exists anywhere in the schema. This gives every upcoming release a stable relational foundation without risking cross clinic leaks or expensive table rewrites later.

## Requirements

**User stories**:
- As a clinic owner, I want all clinic data isolated strictly to my clinic with zero clinical records stored so that patient privacy and regulatory boundaries hold from day one.
- As a clinic receptionist, I want appointment imports, reminders, stock movements, and insurer chase tasks guarded against accidental duplicates so that retrying an action never double messages a patient or corrupts counts.
- As a developer building Releases 1 through 4, I want one clean Prisma schema and typed tenant scoped database helper so that every domain service enforces clinic isolation and data integrity automatically.

**Acceptance criteria**:
- **AC-1**: Running `prisma migrate deploy` on a fresh PostgreSQL 17 database creates all 20 core tables, enums, indexes, composite foreign keys, partial unique indexes, and `CHECK` constraints with zero errors, and `prisma generate` compiles cleanly under strict TypeScript.
- **AC-2**: Every tenant owned table carries a required `clinic_id` column, and every cross table foreign key between two tenant owned tables (including staff assignment and actor references to `ClinicMembership`) is a composite foreign key on `(clinic_id, id)` or `(clinic_id, user_id)` with explicit `onDelete: Restrict` so PostgreSQL physically rejects linking rows from two different clinics.
- **AC-3**: A typed tenant scoped Prisma client helper (`getTenantDb(ctx)` in `src/server/db/tenant.ts`) automatically enforces `clinicId` from server side `TenantContext` via `AND` wrapping on all reads, injects `clinicId` on writes, rejects conflicting or mutated `clinicId` with `TenantContextError`, blocks `update`/`delete` on the five append only models, and omits global models and raw SQL escape hatches.
- **AC-4**: All money columns store integer minor units (`unit_price_minor` in EGP piasters, zero or positive via `CHECK` constraint), all timestamps store UTC (`TIMESTAMPTZ(3)`), all clinic local calendar dates use `DATE` converted via `toClinicLocalDate`, all phone columns store normalized E.164 strings, and no column anywhere in the schema stores clinical text, diagnoses, medical attachments, or derived `hours_waiting`.
- **AC-5**: Database unique constraints guarantee idempotency across key workflows: CSV appointment import on `(clinic_id, patient_id, starts_at)`, scheduled reminders on `(clinic_id, appointment_id, template_name, template_version, send_date)` where `is_manual_resend = false`, inbound and outbound `MessageEvent` rows on `provider_event_id`, notifications on `(clinic_id, dedupe_key)` plus open `LOW_STOCK` partial uniqueness, and daily insurer chase tasks on `(clinic_id, approval_request_id, chase_date)`.
- **AC-6**: Deleting a patient anonymizes the row in place when historical rows exist (or hard deletes when zero referencing rows exist), clears raw phone PII, and writes a keyed HMAC hash to `phone_tombstones` (unique per clinic) in the same transaction so a later import never recreates or re messages that number; deleting a `Material` or `Supplier` with history is refused by PostgreSQL `RESTRICT` foreign keys in favor of `archived_at`.
- **AC-7**: PostgreSQL `CHECK` constraints enforce domain invariants directly in the database: `unit_price_minor >= 0`, `quantity_priced > 0`, `threshold_percent > 0`, `quantity_delta <> 0`, `default_turnaround_hours > 0`, `promised_turnaround_hours > 0`, `ends_at IS NULL OR ends_at > starts_at`, `anonymized_at IS NOT NULL OR phone_e164 IS NOT NULL`, non empty `reason` and `source_reference`, and non empty `close_reason` plus `closed_at` whenever `ApprovalRequest.status` is `REJECTED` or `ABANDONED`.
- **AC-8**: A deterministic seed script (`prisma/seed.ts`, run via `tsx` and guarded against production) populates one clearly flagged fictional demo clinic (`isDemo = true`) with realistic Arabic and English fixture records across all five domains using zero real patient data, and re running the seed is idempotent.

## Decision

**Chosen option**: Option 1: Cohesive baseline Prisma schema for Releases 1 to 4 with typed Prisma tenant extension and composite foreign keys.

Define all 20 operational tables for Releases 1 through 4 in one clean Prisma 6 schema and baseline migration, enforce tenant boundaries with both a strict Prisma `$extends` scoped client and PostgreSQL composite foreign keys, and add PostgreSQL partial unique indexes and `CHECK` constraints for idempotency and domain invariants.

**Implementation skills**: `prisma-client-api` (`prisma/skills`, `.agents/skills/prisma-client-api/`) · `prisma-cli` (`prisma/skills`, `.agents/skills/prisma-cli/`) · `neon-postgres` (`neondatabase/agent-skills`, `C:/Users/Ahmed/.gemini/config/skills/neon-postgres/`) · `vitest` (`antfu/skills`, `.agents/skills/vitest/`)

## Feature design

**Data model sketch**:

All primary keys use `String @id @default(uuid())` (UUID strings stored as `TEXT`). Prisma field names use `camelCase` and map to `snake_case` PostgreSQL columns and plural `snake_case` tables via `@map` and `@@map`. All timestamps use `DateTime @db.Timestamptz(3)` in UTC; clinic local calendar dates use `DateTime @db.Date`. Every foreign key on tenant owned relations explicitly declares `onDelete: Restrict` so PostgreSQL never attempts a bare `ON DELETE SET NULL` against a non nullable `clinic_id` column (which would crash with error `23502`).

**Domain A: Tenancy, identity, and audit (4 models)**

| Model (`@@map`) | Key fields (req unless `?`) | Constraints and indexes |
|---|---|---|
| `Clinic` (`clinics`) | `id`, `name`, `slug`, `defaultCurrency` (`"EGP"`), `timezone` (`"Africa/Cairo"`), `defaultLocale` (`Locale`, default `AR`), `reminderSendHour` (`Int`, default `18`), `allowNegativeStock` (`Boolean`, default `false`), `defaultLowStockThreshold` (`Int`, default `5`), `isDemo` (`Boolean`, default `false`), `whatsappPhoneNumberId?`, `whatsappBusinessAccountId?`, `createdAt`, `updatedAt` | `slug` unique; `whatsappPhoneNumberId` unique (allows multiple `NULL`s so unmatched Meta webhooks route to one clinic unambiguously); `CHECK (reminder_send_hour BETWEEN 0 AND 23)`; `CHECK (default_low_stock_threshold >= 0)`. Zero provider secrets stored here. |
| `User` (`users`) | `id`, `email`, `emailVerified` (`Boolean`, default `false`), `displayName`, `image?`, `status` (`UserStatus`: `ACTIVE`, `DISABLED`), `createdAt`, `updatedAt` | `email` unique. Feature 5 maps Better Auth `user.fields: { name: "displayName" }`, `advanced.database.generateId: "uuid"`, and attaches `Session`, `Account`, and `Verification` tables to `User.id`. |
| `ClinicMembership` (`clinic_memberships`) | `id`, `clinicId`, `userId`, `role` (`ClinicRole`: `OWNER`, `DESK`, `OPERATOR`), `permissions` (`String[]`, default `[]`), `notificationPreferences` (`Json`, default `{}`), `active` (`Boolean`, default `true`), `createdAt`, `updatedAt` | `@@unique([clinicId, userId])`, `@@unique([clinicId, id])`; FK `clinicId -> Clinic.id` (`Restrict`), `userId -> User.id` (`Restrict`). Deactivate staff via `active = false`, never hard delete. |
| `AuditLog` (`audit_logs`) | `id`, `clinicId`, `actorUserId?`, `actorSource` (`ActorSource`: `MANUAL`, `JOB`, `WEBHOOK`), `action`, `entityType`, `entityId`, `metadata` (`Json`, default `{}`), `createdAt` | Append only. Optional composite FK `(clinicId, actorUserId) -> ClinicMembership(clinicId, userId)` (`Restrict`). Indexes `[clinicId, entityType, entityId, createdAt]` and `[clinicId, createdAt]`. Metadata never holds raw PII. |

**Domain B: Patients, consent, and tombstones (3 models)**

| Model (`@@map`) | Key fields (req unless `?`) | Constraints and indexes |
|---|---|---|
| `Patient` (`patients`) | `id`, `clinicId`, `fullName`, `phoneE164?`, `preferredLocale` (`Locale`, default `AR`), `operationalNotes?`, `messagingOptedOut` (`Boolean`, default `false`), `messagingOptedOutAt?`, `archivedAt?`, `anonymizedAt?`, `createdAt`, `updatedAt` | `@@unique([clinicId, id])`, `@@unique([clinicId, phoneE164])` (PostgreSQL allows multiple `NULL`s for anonymized rows). `CHECK (anonymized_at IS NOT NULL OR phone_e164 IS NOT NULL)`. Index `[clinicId, archivedAt]`. Zero clinical columns. |
| `PatientConsent` (`patient_consents`) | `id`, `clinicId`, `patientId`, `purpose` (`ConsentPurpose`: `APPOINTMENT_ADMIN`, `MARKETING_RECALL`), `granted` (`Boolean`), `source` (`ConsentSource`: `CSV_IMPORT`, `DESK_MANUAL`, `WHATSAPP_OPT_IN`, `WHATSAPP_STOP`), `recordedByUserId?`, `recordedAt` | Append only ledger. Composite FKs to `Patient(clinicId, id)` and optional `ClinicMembership(clinicId, userId)` (both `Restrict`). Index `[clinicId, patientId, purpose, recordedAt]`. |
| `PhoneTombstone` (`phone_tombstones`) | `id`, `clinicId`, `phoneHash`, `reason` (`TombstoneReason`: `PATIENT_DELETED`, `PERMANENT_OPT_OUT`), `tombstonedByUserId?`, `createdAt` | `@@unique([clinicId, phoneHash])`. Optional composite FK to `ClinicMembership(clinicId, userId)` (`Restrict`). Stores lowercase hex `HMAC-SHA256(clinicId + ":" + phoneE164)` so deleted numbers stay blocked without retaining raw phone PII. |

**Domain C: Doctors, appointments, reminders, and messaging (4 models)**

| Model (`@@map`) | Key fields (req unless `?`) | Constraints and indexes |
|---|---|---|
| `Doctor` (`doctors`) | `id`, `clinicId`, `displayName`, `branchName?`, `active` (`Boolean`, default `true`), `createdAt`, `updatedAt` | `@@unique([clinicId, id])`. Index `[clinicId, active]`. |
| `Appointment` (`appointments`) | `id`, `clinicId`, `patientId`, `doctorId?`, `branchName?`, `startsAt`, `endsAt?`, `status` (`AppointmentStatus`: `BOOKED`, `CONFIRMED`, `CANCELLED`, `NO_SHOW`, `SEEN`), `source` (`AppointmentSource`: `MANUAL`, `IMPORT`), `operationalNotes?`, `statusChangedAt?`, `statusChangedByUserId?`, `statusChangeSource?` (`ActorSource`), `lastManualResendAt?`, `createdAt`, `updatedAt` | `@@unique([clinicId, id])`, `@@unique([clinicId, patientId, startsAt])` (CSV import dedup). `CHECK (ends_at IS NULL OR ends_at > starts_at)`. Composite FKs to `Patient`, optional `Doctor`, and optional `ClinicMembership` (all `Restrict`). Index `[clinicId, startsAt, status]`. |
| `Reminder` (`reminders`) | `id`, `clinicId`, `appointmentId`, `patientId`, `templateName`, `templateVersion`, `language` (`Locale`), `scheduledFor`, `sendDate` (`@db.Date`), `sentAt?`, `providerMessageId?`, `status` (`ReminderStatus`: `SCHEDULED`, `SENT`, `DELIVERED`, `READ`, `FAILED`, `CANCELLED`, `SKIPPED`), `isManualResend` (`Boolean`, default `false`), `failureCode?`, `skipReason?`, `attemptCount` (`Int`, default `0`), `createdAt`, `updatedAt` | `@@unique([clinicId, id])`, `providerMessageId` unique. Partial unique index in SQL: `UNIQUE (clinic_id, appointment_id, template_name, template_version, send_date) WHERE is_manual_resend = false`. Composite FKs to `Appointment` and `Patient` (`Restrict`). Index `[clinicId, sendDate, status]`. |
| `MessageEvent` (`message_events`) | `id`, `clinicId`, `reminderId?`, `appointmentId?`, `patientId?`, `direction` (`MessageDirection`: `OUTBOUND`, `INBOUND`), `providerMessageId?`, `providerEventId`, `eventType` (`MessageEventType`: `SENT`, `DELIVERED`, `READ`, `FAILED`, `BUTTON_CONFIRM`, `BUTTON_CANCEL`, `TEXT_REPLY`, `STOP_KEYWORD`), `replyText?`, `needsAttention` (`Boolean`, default `false`), `attentionResolvedAt?`, `attentionResolvedByUserId?`, `payloadRedacted` (`Json`, default `{}`), `occurredAt`, `createdAt` | Append only (except resolving `needsAttention` fields in Feature 8; wait: keep `MessageEvent` strictly append only for payload/event fields and allow updating only `needsAttention`, `attentionResolvedAt`, `attentionResolvedByUserId` in Feature 8, or track resolution in `AuditLog`; `getTenantDb` allows updating only the attention resolution fields on `MessageEvent` while blocking all updates/deletes on the other four append only tables). `providerEventId` unique. `providerMessageId` nullable for pre accept outbound failures. Composite FKs to optional `Reminder`, `Appointment`, `Patient`, and `ClinicMembership` (all `Restrict`). Indexes `[clinicId, providerMessageId]`, `[clinicId, needsAttention, occurredAt]`, `[clinicId, occurredAt]`. |

**Domain D: Materials, suppliers, stock ledger, and price tracking (6 models)**

| Model (`@@map`) | Key fields (req unless `?`) | Constraints and indexes |
|---|---|---|
| `Material` (`materials`) | `id`, `clinicId`, `name`, `category?`, `unit` (`MaterialUnit`: `PIECE`, `BOX`, `ML`, `G`), `lowStockThreshold?` (`Int`), `onHandQuantity` (`Int`, default `0`), `archivedAt?`, `createdAt`, `updatedAt` | `@@unique([clinicId, id])`. Partial unique index in SQL: `UNIQUE (clinic_id, name) WHERE archived_at IS NULL` (allows recreating a material name after archiving). `CHECK (low_stock_threshold IS NULL OR low_stock_threshold >= 0)`. `onHandQuantity` is updated atomically inside `$transaction` and verified nightly against `SUM(StockMovement.quantityDelta)`. |
| `Supplier` (`suppliers`) | `id`, `clinicId`, `name`, `phoneE164?`, `notes?`, `archivedAt?`, `createdAt`, `updatedAt` | `@@unique([clinicId, id])`. Partial unique index in SQL: `UNIQUE (clinic_id, name) WHERE archived_at IS NULL`. |
| `StockMovement` (`stock_movements`) | `id`, `clinicId`, `materialId`, `movementType` (`StockMovementType`: `PURCHASE_IN`, `USE_OUT`, `COUNT_CORRECTION`, `WASTE`), `quantityDelta` (`Int`), `resultingOnHand` (`Int`), `negativeStockFlag` (`Boolean`, default `false`), `reason`, `actorUserId`, `occurredAt`, `createdAt` | Append only. `CHECK (quantity_delta <> 0)` and `CHECK (length(trim(reason)) > 0)`. Composite FKs to `Material(clinicId, id)` and `ClinicMembership(clinicId, userId)` (both `Restrict`). Index `[clinicId, materialId, occurredAt]`. |
| `MaterialPriceObservation` (`material_price_observations`) | `id`, `clinicId`, `materialId`, `supplierId`, `unitPriceMinor` (`Int`), `currencyCode` (`String`, default `"EGP"`, `@db.VarChar(3)`), `quantityPriced` (`Decimal @db.Decimal(10, 3)`, default `1`), `unitPriced` (`String`), `observedAt` (`@db.Date`), `sourceType` (`PriceSourceType`: `INVOICE`, `QUOTE`, `RECEIPT`, `OTHER`), `sourceReference`, `notes?`, `createdByUserId`, `createdAt` | Append only. `unitPriceMinor` is the total minor unit amount paid for `quantityPriced` of `unitPriced` (for example, `25000` piasters for `1` `"box of 100"`). `CHECK (unit_price_minor >= 0)`, `CHECK (quantity_priced > 0)`, `CHECK (currency_code ~ '^[A-Z]{3}$')`, `CHECK (length(trim(source_reference)) > 0)`. Composite FKs to `Material`, `Supplier`, and `ClinicMembership` (all `Restrict`). Index `[clinicId, materialId, supplierId, currencyCode, observedAt, createdAt]`. |
| `MaterialPriceAlertRule` (`material_price_alert_rules`) | `id`, `clinicId`, `materialId?`, `direction` (`PriceAlertDirection`: `INCREASE`, `DECREASE`, `BOTH`, default `INCREASE`), `thresholdPercent` (`Decimal @db.Decimal(5, 2)`), `enabled` (`Boolean`, default `true`), `createdAt`, `updatedAt` | `CHECK (threshold_percent > 0)`. Partial unique indexes in SQL: `UNIQUE (clinic_id) WHERE material_id IS NULL` (one clinic default) and `UNIQUE (clinic_id, material_id) WHERE material_id IS NOT NULL` (one override per material). Optional composite FK to `Material` (`Restrict`). |
| `Notification` (`notifications`) | `id`, `clinicId`, `recipientUserId`, `type` (`NotificationType`: `LOW_STOCK`, `LOW_STOCK_ESCALATION`, `PRICE_CHANGE`, `REMINDER_FAILURE`, `APPROVAL_OVERDUE`), `title`, `payload` (`Json`, default `{}`), `relatedEntityType`, `relatedEntityId`, `dedupeKey`, `status` (`NotificationStatus`: `OPEN`, `ACKNOWLEDGED`, `RESOLVED`, default `OPEN`), `escalatedAt?`, `readAt?`, `acknowledgedAt?`, `acknowledgedByUserId?`, `createdAt` | `@@unique([clinicId, dedupeKey])`. Partial unique index in SQL: `UNIQUE (clinic_id, related_entity_id, recipient_user_id) WHERE type = 'LOW_STOCK' AND status = 'OPEN'`. Composite FKs to `ClinicMembership(clinicId, userId)` for `recipientUserId` and optional `acknowledgedByUserId` (both `Restrict`). Index `[clinicId, recipientUserId, status, createdAt]`. |

**Domain E: Insurers and pre approval chasing (3 models)**

| Model (`@@map`) | Key fields (req unless `?`) | Constraints and indexes |
|---|---|---|
| `Insurer` (`insurers`) | `id`, `clinicId`, `name`, `contactChannel`, `portalUrl?`, `defaultTurnaroundHours` (`Int`), `active` (`Boolean`, default `true`), `createdAt`, `updatedAt` | `@@unique([clinicId, id])`. Partial unique index in SQL: `UNIQUE (clinic_id, name) WHERE active = true`. `CHECK (default_turnaround_hours > 0)`. |
| `ApprovalRequest` (`approval_requests`) | `id`, `clinicId`, `patientId`, `insurerId`, `serviceCode`, `requestedAt`, `promisedTurnaroundHours` (`Int`), `insurerReference?`, `status` (`ApprovalStatus`: `REQUESTED`, `CHASING`, `APPROVED`, `REJECTED`, `ABANDONED`, default `REQUESTED`), `nextChaseAt?`, `closedAt?`, `closedByUserId?`, `closeReason?`, `createdAt`, `updatedAt` | `@@unique([clinicId, id])`. `CHECK (promised_turnaround_hours > 0)`, `CHECK (status NOT IN ('REJECTED', 'ABANDONED') OR (close_reason IS NOT NULL AND length(trim(close_reason)) > 0))`, and `CHECK ((status IN ('APPROVED', 'REJECTED', 'ABANDONED') AND closed_at IS NOT NULL) OR (status IN ('REQUESTED', 'CHASING') AND closed_at IS NULL))`. Composite FKs to `Patient`, `Insurer`, and optional `ClinicMembership` (all `Restrict`). Index `[clinicId, status, requestedAt]`. Zero clinical text, zero attachments, zero stored `hours_waiting`. |
| `ApprovalChaseTask` (`approval_chase_tasks`) | `id`, `clinicId`, `approvalRequestId`, `chaseDate` (`@db.Date`), `channel?`, `contactedPerson?`, `insurerReference?`, `outcome?`, `status` (`ChaseTaskStatus`: `OPEN`, `COMPLETED`, default `OPEN`), `assignedUserId?`, `completedAt?`, `createdAt`, `updatedAt` | `@@unique([clinicId, approvalRequestId, chaseDate])` (at most one chase task per approval per day). Composite FKs to `ApprovalRequest(clinicId, id)` and optional `ClinicMembership(clinicId, userId)` (both `Restrict`). |

**State transitions**:
- `Appointment.status`: `BOOKED` -> `CONFIRMED` | `CANCELLED` | `NO_SHOW` | `SEEN`; `CONFIRMED` -> `CANCELLED` | `NO_SHOW` | `SEEN`. Terminal states: `CANCELLED`, `NO_SHOW`, `SEEN` (marking `NO_SHOW` requires `startsAt <= now`).
- `Reminder.status`: `SCHEDULED` -> `SENT` | `FAILED` | `CANCELLED` | `SKIPPED`; `FAILED` -> `SENT` (on bounded retry updating `attemptCount` in place); `SENT` -> `DELIVERED` | `READ` | `FAILED`; `DELIVERED` -> `READ`.
- `ApprovalRequest.status`: `REQUESTED` -> `CHASING` | `APPROVED` | `REJECTED` | `ABANDONED`; `CHASING` -> `APPROVED` | `REJECTED` | `ABANDONED`. Terminal states: `APPROVED`, `REJECTED`, `ABANDONED` (`REJECTED` and `ABANDONED` require non empty `closeReason`; all terminal states require `closedAt`).
- `Notification.status`: `OPEN` -> `ACKNOWLEDGED` | `RESOLVED`. Escalation after 7 days sets `escalatedAt` on the original `LOW_STOCK` row and inserts one `LOW_STOCK_ESCALATION` notification.

**API surface** (internal database and helper contract in `src/server/db/` and `src/server/lib/`, no HTTP endpoints in Feature 3):

| Symbol | Signature | Key inputs | Key outputs | Auth / Scope | Key errors |
|---|---|---|---|---|---|
| `getTenantDb` (`src/server/db/tenant.ts`) | `getTenantDb(ctx: TenantContext)` | `ctx: { clinicId, userId, role }` (req) | Scoped Prisma client exposing the 18 tenant models + interactive `$transaction` (with scoped `tx`) | Verified server `TenantContext` | `TenantContextError` (maps to HTTP 403/500 in `src/server/lib/errors.ts`) if `clinicId` is empty, caller passes conflicting `clinicId`, tries to mutate `clinicId`, or attempts `update`/`delete` on append only models (`AuditLog`, `PatientConsent`, `StockMovement`, `MaterialPriceObservation`) |
| `getSystemDb` (`src/server/db/prisma.ts`) | `getSystemDb()` | none | Unscoped `PrismaClient` (aliases `getPrismaClient()` for auth lookup, webhook lookup by `whatsappPhoneNumberId`/`providerMessageId`, health check, and seeds) | Server internal only (never called directly from tenant route handlers) | Database connection error |
| `normalizePhoneE164` (`src/server/lib/phone.ts`) | `normalizePhoneE164(raw: string, defaultCountry?: "EG")` | Raw phone string (req) | Normalized E.164 string (`^\+[1-9]\d{7,14}$`) | Pure helper | `ValidationError` (HTTP 422) on unparseable number; converts Arabic Indic digits (`٠` to `٩`), strips spaces/dashes, turns `00` into `+`, turns Egyptian `01...` into `+201...`, rejects malformed `+200...` |
| `hashPhoneForTombstone` (`src/server/lib/phone.ts`) | `hashPhoneForTombstone(clinicId: string, phoneE164: string)` | `clinicId`, normalized E.164 phone (req) | Lowercase hex `HMAC-SHA256(clinicId + ":" + phoneE164)` | Server internal | `ValidationError` if phone is not E.164; `EnvError` if `TOMBSTONE_HMAC_SECRET` (< 32 bytes / 64 hex chars) is missing |
| `toClinicLocalDate` (`src/server/lib/time.ts`) | `toClinicLocalDate(utcDate: Date, timeZone?: string)` | UTC `Date`, IANA zone (default `Africa/Cairo`) | UTC midnight `Date` (`Date.UTC(y, m - 1, d)`) safe for Prisma `@db.Date` columns | Pure helper | Throws `ValidationError` on invalid date |

**`getTenantDb(ctx)` operation rules**:
- **Reads (`findFirst`, `findMany`, `findUnique`, `findFirstOrThrow`, `findUniqueOrThrow`, `count`, `aggregate`, `groupBy`)**: wrap `args.where` as `{ AND: [args.where ?? {}, { clinicId: ctx.clinicId }] }`. If `args.where` explicitly specifies a different `clinicId`, throw `TenantContextError`.
- **Creates (`create`, `createMany`, `createManyAndReturn`, `upsert.create`)**: inject `clinicId: ctx.clinicId` on single objects and every item in arrays; throw `TenantContextError` if caller supplied a conflicting `clinicId`.
- **Updates and deletes (`update`, `updateMany`, `updateManyAndReturn`, `delete`, `deleteMany`, `upsert.update`)**: scope `where` with `AND`, forbid mutating `clinicId` in `data` (throw `TenantContextError`), and reject `update`/`updateMany`/`delete`/`deleteMany` on `AuditLog`, `PatientConsent`, `StockMovement`, and `MaterialPriceObservation`. On `MessageEvent`, reject `delete`/`deleteMany` and allow `update` only on `needsAttention`, `attentionResolvedAt`, and `attentionResolvedByUserId`.
- **Stripped surfaces**: TypeScript return type omits `clinic`, `user`, `$queryRaw`, `$executeRaw`, `$queryRawUnsafe`, and `$executeRawUnsafe`. Interactive `$transaction(fn)` passes a scoped `tx` enforcing the same rules.

**Value sourcing**:

| Action | Value produced / displayed | Source |
|---|---|---|
| Tenant scoped query via `getTenantDb(ctx)` | `clinic_id` filter and write value | `TenantContext.clinicId` populated from server session membership (Feature 5), never from client input |
| Reminder idempotency check | `send_date` (clinic local calendar day) | `toClinicLocalDate(Appointment.startsAt, Clinic.timezone)` (default `Africa/Cairo`) |
| Daily insurer chase task dedup | `chase_date` (clinic local calendar day) | `toClinicLocalDate(nowUtc(), Clinic.timezone)` |
| Inbound/outbound `MessageEvent` idempotency | `provider_event_id` | Inbound message/button reply: Meta `messages[].id`; delivery status webhook: `${statuses[].id}:${status}`; outbound send attempt: `out:${reminderId}:${attemptCount}:${outcome}` |
| Notification deduplication | `dedupe_key` | `LOW_STOCK`: `low_stock:${materialId}:${crossingMovementId}:${recipientUserId}`; `LOW_STOCK_ESCALATION`: `low_stock_esc:${lowStockNotificationId}:${recipientUserId}`; `PRICE_CHANGE`: `price_change:${observationId}:${ruleId}:${recipientUserId}`; `REMINDER_FAILURE`: `reminder_failure:${reminderId}:${attemptCount}:${recipientUserId}`; `APPROVAL_OVERDUE`: `approval_overdue:${approvalRequestId}:${chaseDateIso}:${recipientUserId}` |
| Approval chase list | `hours_waiting` | Computed at read time as `(nowUtc() - ApprovalRequest.requestedAt)` in hours; never stored in a column |
| Phone tombstone creation and import block | `phone_hash` | `hashPhoneForTombstone(clinicId, phoneE164)` using `TOMBSTONE_HMAC_SECRET` from `src/server/lib/env.ts` |
| Patient deletion with history | Anonymized `Patient` row | Sets `fullName = "Deleted Patient"`, `phoneE164 = null`, `operationalNotes = null`, `messagingOptedOut = true`, `messagingOptedOutAt = now`, `anonymizedAt = now`, and inserts `PhoneTombstone` in the same `$transaction` |
| Low stock threshold evaluation | Effective threshold | `Material.lowStockThreshold` if non null, else `Clinic.defaultLowStockThreshold` |
| Stock movement and price concurrency | `resulting_on_hand` and prior price | Atomic conditional SQL `UPDATE materials SET on_hand_quantity = on_hand_quantity + $delta ... RETURNING on_hand_quantity` inside `$transaction` before inserting `StockMovement`; `SELECT ... FROM materials WHERE clinic_id = $c AND id = $m FOR UPDATE` before comparing `MaterialPriceObservation` |
| Demo sandbox isolation | Fictional clinic marker | `Clinic.isDemo` boolean column (`true` for seeded demo clinic, `false` for real clinics) |

**Key invariants**:
- Every tenant owned row belongs to exactly one `Clinic`; composite foreign keys with `onDelete: Restrict` prevent any cross clinic relation at the database layer.
- `StockMovement`, `MaterialPriceObservation`, `PatientConsent`, and `AuditLog` are strictly append only; `MessageEvent` is append only except for desk attention resolution fields.
- `Material.onHandQuantity` always equals `SUM(StockMovement.quantityDelta)` for that material, updated via an atomic conditional `UPDATE ... RETURNING` inside the same `$transaction` as the `StockMovement` insert and verified nightly.
- No clinical field (diagnosis, clinical note, treatment plan, medical attachment) exists in any table.
- `ApprovalRequest` never stores `hoursWaiting` and never closes as `REJECTED` or `ABANDONED` without a non empty `closeReason` and `closedAt`.
- `Material` and `Supplier` rows with history cannot be hard deleted (`onDelete: Restrict`); they are archived via `archivedAt`.

**Security model**:
- **Compliance scope**: Egyptian Personal Data Protection Law No. 151 of 2020 applies to `Patient` names, phone numbers, and consent records. Qualified local legal review is required before storing real patient data in production.
- **Tenant isolation**: All service queries for clinic data go through `getTenantDb(ctx)` which enforces `clinicId` from server session membership. Composite FKs enforce the same boundary in PostgreSQL. `getSystemDb()` is restricted to auth sign in, webhook routing, health checks, and seed scripts.
- **PII minimization and tombstoning**: Patient deletion anonymizes the row when historical rows exist (or hard deletes when unreferenced), clears raw phone numbers, and records only a keyed `HMAC-SHA256` digest in `phone_tombstones`.
- **Audit trail**: `AuditLog` records actor, source (`MANUAL`, `JOB`, `WEBHOOK`), action, entity, and redacted metadata for all security, state transition, price, and configuration changes.

**Configuration required**:
- `TOMBSTONE_HMAC_SECRET`: minimum 64 hex character (32 byte) random secret used by `hashPhoneForTombstone` to key `HMAC-SHA256` phone digests (validated lazily in `src/server/lib/env.ts` and documented in `.env.example`).
- `ALLOW_PROD_SEED` (optional, default unset): safety guard required if anyone intentionally runs `prisma/seed.ts` when `NODE_ENV === "production"`.

**Critical test scenarios**:
- Happy path: applying migrations on a clean local Postgres 17 instance and running `prisma/seed.ts` twice produces one demo clinic (`isDemo = true`) with exact expected fixture counts across all five domains and zero duplicates, verifies **AC-1**, **AC-8**.
- Cross tenant isolation: creating a `Patient` in Clinic A and attempting to link an `Appointment` in Clinic B (or assigning a Clinic A user to a Clinic B `Notification`) fails at the PostgreSQL composite FK layer, and `getTenantDb(clinicBCtx)` returns zero Clinic A rows and throws `TenantContextError` on tampered `clinicId` or `OR` bypass attempts, verifies **AC-2**, **AC-3**.
- Append only and deletion safety: `getTenantDb` rejects `update`/`delete` on `StockMovement`, `MaterialPriceObservation`, `PatientConsent`, and `AuditLog`; anonymizing a `Patient` with appointments clears `phoneE164`, sets `anonymizedAt`, and creates a unique `PhoneTombstone`; hard deleting a `Material` with a `StockMovement` fails with PostgreSQL `RESTRICT`, verifies **AC-3**, **AC-6**.
- Idempotency constraints: inserting duplicate `(clinicId, patientId, startsAt)` appointments, duplicate scheduled `Reminder` rows for the same Cairo `sendDate`, duplicate `MessageEvent.providerEventId`, duplicate `Notification.dedupeKey` or two open `LOW_STOCK` notifications for the same material/recipient, or duplicate daily `ApprovalChaseTask` rows raises `P2002`, while a manual resend (`isManualResend = true`) succeeds alongside a scheduled reminder, verifies **AC-5**.
- Domain CHECK and helper invariants: inserting negative `unitPriceMinor`, zero `quantityDelta`, `endsAt <= startsAt`, or `REJECTED` approval with null `closeReason` fails at PostgreSQL; `normalizePhoneE164` handles Arabic Indic digits and Egyptian `01...` formats; `toClinicLocalDate` maps `2026-12-31T22:30:00Z` to `2027-01-01` in `Africa/Cairo`, verifies **AC-4**, **AC-7**.

## Build plan

Ordered under **Skateboard**: establish the complete baseline schema, constraints, and error/helper contracts first so every Release 1 through Release 4 feature builds on one stable migration, then add the strict tenant scoped client wrapper, deterministic demo seed, and real PostgreSQL integration tests.

1. Define all 20 models, enums, `@map`/`@@map` snake_case mappings, indexes, and `onDelete: Restrict` composite foreign keys in `prisma/schema.prisma` (with zero clinical columns and zero stored `hoursWaiting`), satisfies **AC-1**, **AC-2**, **AC-4**.
2. Generate the baseline Prisma migration via `prisma migrate dev` and append custom SQL for all PostgreSQL `CHECK` constraints and partial unique indexes (scheduled reminder idempotency, open low stock notification dedup, clinic default vs material price alert rule uniqueness, active/unarchived name uniqueness), satisfies **AC-1**, **AC-5**, **AC-6**, **AC-7**.
3. Add `TOMBSTONE_HMAC_SECRET` to `.env.example` and lazy Zod validation in `src/server/lib/env.ts`, add typed error classes (`TenantContextError`, `ValidationError`) in `src/server/lib/errors.ts`, add `toClinicLocalDate` in `src/server/lib/time.ts`, and implement `normalizePhoneE164` plus `hashPhoneForTombstone` in `src/server/lib/phone.ts`, satisfies **AC-4**, **AC-6**.
4. Implement the strict Prisma `$extends` tenant scoped wrapper `getTenantDb(ctx)` in `src/server/db/tenant.ts` and `getSystemDb()` aliasing `getPrismaClient()` in `src/server/db/prisma.ts`, covering all 18 tenant owned models, `AND` where wrapping, tamper rejection, and append only guards, satisfies **AC-2**, **AC-3**.
5. Install `tsx` as a dev dependency, wire `"prisma": { "seed": "tsx prisma/seed.ts" }` in `package.json`, and write an idempotent, production guarded `prisma/seed.ts` using fixed deterministic UUIDs to populate one fictional Arabic and English demo clinic (`isDemo = true`) across all five domains, satisfies **AC-8**.
6. Add a separate `pnpm test:integration` script (and unit tests under `pnpm test` for pure phone/date helpers) plus Vitest integration tests against local Docker PostgreSQL covering migration integrity, composite FK cross clinic rejection, `getTenantDb` scoping, idempotency unique constraints, `CHECK`/`RESTRICT` constraints, anonymization tombstones, and seed idempotency, satisfies **AC-1**, **AC-2**, **AC-3**, **AC-4**, **AC-5**, **AC-6**, **AC-7**, **AC-8**.

## Consequences

**Positive**:
- Releases 1 through 4 share one coherent, audited schema with zero cross clinic relation leaks and consistent `snake_case` naming from migration one.
- Database level partial unique indexes, `CHECK` constraints, and `RESTRICT` foreign keys protect data integrity even under concurrent retries or service bugs.
- Keyed `HMAC-SHA256` phone tombstones plus in place anonymization let clinics honor deletion requests without breaking historical foreign keys or retaining raw phone PII.
- Explicit `toClinicLocalDate` conversion eliminates timezone drift bugs on Cairo calendar day uniqueness constraints.

**Negative / tradeoffs**:
- Composite foreign keys add `@@unique([clinicId, id])` indexes on parent tables and slightly more verbose Prisma relation definitions.
- Custom SQL `CHECK` constraints and partial unique indexes live in migration SQL rather than Prisma schema syntax; all schema changes must use `prisma migrate dev`/`deploy` (never `prisma db push`) so custom SQL is preserved.
- Rotating `TOMBSTONE_HMAC_SECRET` in the future would break matching against older `phone_tombstones` digests unless key versioning is added before rotation.
- Prisma `$extends` protects ORM queries, but any future raw SQL reporting query (`$queryRaw`) must still explicitly filter by `clinic_id` and be covered by a cross tenant test.
- Running database integration tests requires PostgreSQL 17 (`docker compose up -d` locally or a `postgres:17-alpine` service container in CI), so unit tests (`pnpm test`) and DB integration tests (`pnpm test:integration`) stay cleanly separated until CI adds Postgres.

**Neutral**:
- Deferred modules (`Enquiry`, `PatientInteraction`, dormant recall batches, billing) are intentionally excluded and will be added in their own migrations only if promoted from Deferred.
- Prisma 6 generates `@default(uuid())` in Node.js rather than as PostgreSQL `DEFAULT` DDL; all writes go through Prisma Client.
- Prisma 6 remains pinned per Spec 0001; the installed `prisma-cli` skill targets Prisma 7, so `/develop` uses Prisma 6 CLI commands.

## Follow-up

- [ ] In Feature 5 (`/architect authentication & clinic workspace`), attach Better Auth `Session`, `Account`, and `Verification` models to `User.id`, configure `user.fields: { name: "displayName" }` and `advanced.database.generateId: "uuid"`, enforce `User.status === "ACTIVE"` during auth/session resolution, and map `ClinicMembership.role` plus `permissions` into `TenantContext`.
- [ ] When adding raw SQL queries in Feature 8 (Desk screen and reminder measurement) or atomic SQL stock updates in Feature 10, add an explicit cross clinic Vitest integration test for every `$queryRaw`/`$executeRaw` call since Prisma `$extends` does not intercept raw SQL.
- [ ] Add a `postgres:17-alpine` service container to `.github/workflows/ci.yml` so `pnpm test:integration` runs automatically in CI alongside `pnpm check`.
- [ ] Note that the installed `.agents/skills/prisma-cli/` skill documents Prisma 7, while ClinicFlow runs Prisma 6 (`package.json`); keep Prisma 6 commands until a deliberate Prisma 7 upgrade is scheduled.

## Rationale

Reasoning and options: see [rationale.md](rationale.md).
