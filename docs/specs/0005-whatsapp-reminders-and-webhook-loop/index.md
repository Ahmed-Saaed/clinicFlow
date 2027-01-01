# 0005. WhatsApp reminders and webhook loop

**Date**: 2027-01-01
**Status**: In Progress

## Summary

ClinicFlow will send scheduled appointment reminders through the Meta WhatsApp Cloud API using versioned Arabic and English templates locked in code, orchestrated by an hourly Inngest schedule in `Africa/Cairo` time. Inbound webhooks will verify Meta's HMAC SHA256 signature on the raw request bytes before parsing, deduplicate events per transaction with `provider_event_id`, match confirm and cancel buttons strictly by `provider_message_id`, enforce Arabic and English STOP opt outs before every send, and capture free text replies for the front desk. A configurable Mock provider adapter lets developers and tests run the complete send and webhook loop locally without live Meta credentials.

## Requirements

**User stories**:
- As a clinic owner, I want tomorrow's booked appointments to receive one approved WhatsApp reminder at our configured Cairo hour so patients confirm or cancel without duplicate messages.
- As a clinic receptionist, I want patient confirm and cancel button replies to update appointment statuses automatically within seconds, and free text replies to be captured verbatim so nothing slips through the cracks.
- As a patient, I want replying with an Arabic or English stop word to halt future clinic reminders immediately while respecting my privacy under Egyptian Law 151 of 2020.
- As a clinic receptionist, I want to preview the filled reminder wording and manually resend a failed or missed reminder (at most once per hour per appointment) so I can recover delivery issues cleanly.

**Acceptance criteria**:
- **AC-1**: The scheduled hourly `Africa/Cairo` Inngest cron (`TZ=Africa/Cairo 0 * * * *`) selects only non demo clinics (`isDemo = false`) with a non null `whatsappPhoneNumberId` whose `reminderSendHour` matches the current Cairo hour, finds tomorrow's `BOOKED` appointments in `Africa/Cairo` (using existing `src/server/lib/time.ts` Cairo day helpers), creates at most one non manual `Reminder` row per `(clinic_id, appointment_id, template_name, template_version, send_date)` before fanning out opaque ID events to `reminders/send`, and logs `{ enqueued, duplicateSkipped, eligibilitySkipped }`. Running the job twice creates zero extra `Reminder` rows and logs `enqueued: 0` with `duplicateSkipped: N`.
- **AC-2**: Before every outbound send (scheduled or manual), the service checks patient eligibility in deterministic precedence (`PATIENT_ANONYMIZED`, `PATIENT_ARCHIVED`, `OPTED_OUT`, `PHONE_TOMBSTONED`, plus `APPOINTMENT_CANCELLED` if the appointment is no longer `BOOKED`) using `Patient.anonymizedAt`, `Patient.archivedAt`, `Patient.messagingOptedOut`, and the clinic scoped `PhoneTombstone` HMAC lookup. Ineligible scheduled reminders record `Reminder.status = SKIPPED` with the canonical `skipReason` and never call the provider.
- **AC-3**: Outbound reminders render from a versioned code registry (`appointment_reminder_v1`, version `"1"`, 4 positional parameters: patient name, clinic name, doctor display name or localized fallback `"العيادة"` / `"the clinic"`, and Cairo 12 hour date and time) in `Patient.preferredLocale` (falling back to `Clinic.defaultLocale`), sent through a `WhatsAppProvider` interface (`meta` typed native `fetch` with 10 second timeout and stripped leading `+` on `to`, or offline deterministic `mock`). On success, `Reminder` stores `providerMessageId`, `sentAt`, and `status = SENT`, writes one deduplicated outbound `MessageEvent` (`outbound:<reminderId>:sent`), and reconciles any early status `MessageEvent` that arrived before commit.
- **AC-4**: Transient Meta API failures (`429`, `5xx`, network error, timeout) retry via Inngest `reminders/send` (`retries: 2`, meaning 3 total attempts with exponential backoff) on the same `Reminder` row (`attemptCount` incremented atomically before each send, never creating a second `Reminder`), while permanent `4xx` errors fail immediately with `NonRetriableError`. On terminal failure (permanent error, exhausted retries, or async Meta `failed` status webhook on `SCHEDULED`/`SENT`), `Reminder.status` becomes `FAILED` with canonical `failureCode` (`META_<code>`, `HTTP_<status>`, `TIMEOUT`, `NETWORK_ERROR`, `INVALID_RESPONSE`), one outbound `FAILED` `MessageEvent` (`outbound:<reminderId>:failed`) is recorded, and deduplicated `REMINDER_FAILURE` `Notification` rows are created for active clinic `OWNER` and `DESK` members.
- **AC-5**: `GET /api/webhooks/whatsapp` verifies `hub.verify_token` using SHA256 digest plus `crypto.timingSafeEqual` against `WHATSAPP_WEBHOOK_VERIFY_TOKEN` (`200` plain text `hub.challenge`, `403` on mismatch, `500` fail closed if env is unconfigured). `POST /api/webhooks/whatsapp` enforces a 1 MB raw body cap, reads raw bytes via `request.arrayBuffer()`, and verifies `X-Hub-Signature-256` (`sha256=` prefix plus 64 hex chars compared via `crypto.timingSafeEqual`) against `WHATSAPP_APP_SECRET` before parsing JSON. Any unsigned or mismatched `POST` returns `401`, writes zero database rows, and logs only redacted metadata without payload bytes.
- **AC-6**: Verified inbound webhook `POST` payloads resolve `clinicId` per `change` via `Clinic.whatsappPhoneNumberId` (ignoring unknown or `isDemo` phone number IDs and non message fields with `200` plus redacted warning) and process each event in its own PostgreSQL transaction using `messageEvent.createMany({ skipDuplicates: true })` (duplicate `providerEventId` returns early with zero mutations and `200`, never aborting a transaction). Confirm (`CONFIRM_APPOINTMENT`) and Cancel (`CANCEL_APPOINTMENT`) replies from either Meta template quick replies (`message.button.payload`) or interactive buttons (`message.interactive.button_reply.id`) match strictly by `context.id` (`Reminder.providerMessageId`): Confirm atomically moves `BOOKED` to `CONFIRMED` (idempotent if already `CONFIRMED`), Cancel atomically moves `BOOKED` or `CONFIRMED` to `CANCELLED` and cancels any `SCHEDULED` reminders (idempotent if already `CANCELLED`), unknown `context.id` stores unmatched with `needsAttention = false` and zero appointment changes, and replies arriving on `SEEN`, `NO_SHOW`, or Confirm after `CANCELLED` leave the appointment unchanged with `needsAttention = true`. Unrecognized button payloads are stored as `TEXT_REPLY` with `needsAttention = true`.
- **AC-7**: Inbound Arabic and English stop keywords (`STOP`, `UNSUBSCRIBE`, `إلغاء`, `توقف`, `إيقاف`) match as a **whole message** after stripping Arabic diacritics, normalizing alef/hamza (`أ`/`إ`/`آ` -> `ا`), trimming whitespace and punctuation, and uppercasing. Matched STOP replies resolve the patient via `context.id` or clinic scoped sender phone (`+` prepended to Meta's `message.from` before `normalizePhoneE164`), set `Patient.messagingOptedOut = true` with `messagingOptedOutAt`, append `PatientConsent` (`APPOINTMENT_ADMIN`, `granted = false`, `source = WHATSAPP_STOP`, `recordedByUserId = null`), cancel any `SCHEDULED` reminders for that patient, and record a `STOP_KEYWORD` `MessageEvent` without writing a `PhoneTombstone`. Unhandled free text replies store verbatim `replyText` with `needsAttention = true` (attaching `reminderId`/`appointmentId`/`patientId` via `context.id`, or `patientId` via clinic phone lookup when standalone). Meta delivery status webhooks (`sent`, `delivered`, `read`, `failed`) deduplicate on `inbound:status:<status.id>:<status.status>` and advance `Reminder.status` monotonically via atomic `updateMany` (`SCHEDULED < SENT < DELIVERED < READ`; `failed` transitions only `SCHEDULED`/`SENT`).
- **AC-8**: Authenticated staff endpoints enforce Spec `0004` permissions and `getTenantDb(ctx)`: `GET /api/appointments/[appointmentId]/reminders` (`appointments.reminders.read`) paginates reminders newest first and returns their linked message events; `GET /api/appointments/[appointmentId]/reminders/preview` (`appointments.reminders.read`) returns the exact filled template wording, `buttons: [{ id, label }]`, and eligibility; `POST /api/appointments/[appointmentId]/reminders/resend` (`appointments.reminders.send`) rejects closed (`CANCELLED`, `NO_SHOW`, `SEEN`), past `startsAt`, or ineligible appointments (`409`), atomically claims the 1 hour cooldown on `Appointment.lastManualResendAt` (returning `RateLimitError` `429` with `Retry-After` seconds if within cooldown), dispatches synchronously via `WhatsAppProvider` (`isManualResend = true`, 10 second timeout, no retries), and writes a zero PII `AuditLog` entry.

## Decision

**Chosen option**: Option 1: Hourly Cairo Inngest fan out with thin typed Meta Cloud API adapter and synchronous transactional webhook processing.

Run scheduled reminders through an hourly DST aware `Africa/Cairo` Inngest cron that creates idempotent `Reminder` rows and fans out opaque ID events, send through a `WhatsAppProvider` interface (native `fetch` Meta Cloud API plus offline Mock adapter), and process signed inbound Meta webhooks synchronously per event in isolated PostgreSQL transactions.

**Implementation skills**: `prisma-client-api` (`prisma/skills`, `.agents/skills/prisma-client-api/`) · `vitest` (`antfu/skills`, `.agents/skills/vitest/`)

## Rationale

Reasoning and options: see [rationale.md](rationale.md).

## Feature design

**Data model sketch**:
Reuses the existing Spec `0002` schema with **zero new Prisma migrations**:
- `Clinic`: `id` (UUID PK), `name`, `timezone` (`Africa/Cairo`), `defaultLocale` (`AR` | `EN`), `reminderSendHour` (Int, default `18`), `isDemo` (Boolean), `whatsappPhoneNumberId` (String?, unique), `whatsappBusinessAccountId` (String?).
- `Patient`: `id` (UUID PK), `clinicId` (FK `Clinic`), `fullName`, `phoneE164` (String?), `preferredLocale` (`AR` | `EN`), `messagingOptedOut` (Boolean), `messagingOptedOutAt` (DateTime?), `archivedAt` (DateTime?), `anonymizedAt` (DateTime?). Unique `(clinicId, phoneE164)`.
- `PatientConsent`: append only; `clinicId`, `patientId` (composite FK `Patient`), `purpose` (`APPOINTMENT_ADMIN`), `granted` (Boolean), `source` (`WHATSAPP_STOP`), `recordedByUserId` (nullable, explicitly `null` for webhook writes), `recordedAt`.
- `PhoneTombstone`: `clinicId`, `phoneHash` (keyed HMAC SHA256), `reason`. Unique `(clinicId, phoneHash)`.
- `Appointment`: `id`, `clinicId`, `patientId`, `doctorId` (nullable), `startsAt` (UTC `TIMESTAMPTZ`), `status` (`BOOKED`, `CONFIRMED`, `CANCELLED`, `NO_SHOW`, `SEEN`), `statusChangedAt`, `statusChangedByUserId` (nullable, explicitly `null` for webhook writes), `statusChangeSource` (`MANUAL`, `JOB`, `WEBHOOK`), `lastManualResendAt` (DateTime?).
- `Reminder`: `id`, `clinicId`, `appointmentId`, `patientId`, `templateName`, `templateVersion`, `language` (`AR` | `EN`), `scheduledFor`, `sendDate` (`DATE`), `sentAt`, `providerMessageId` (String?, unique), `status` (`SCHEDULED`, `SENT`, `DELIVERED`, `READ`, `FAILED`, `CANCELLED`, `SKIPPED`), `isManualResend` (Boolean), `failureCode` (String?), `skipReason` (String?), `attemptCount` (Int). Partial unique `(clinic_id, appointment_id, template_name, template_version, send_date) WHERE is_manual_resend = false`.
- `MessageEvent`: append only (except Feature 8 attention resolution); `id`, `clinicId`, `reminderId` (nullable), `appointmentId` (nullable), `patientId` (nullable), `direction` (`OUTBOUND` | `INBOUND`), `providerMessageId` (nullable), `providerEventId` (unique), `eventType` (`SENT`, `DELIVERED`, `READ`, `FAILED`, `BUTTON_CONFIRM`, `BUTTON_CANCEL`, `TEXT_REPLY`, `STOP_KEYWORD`), `replyText` (nullable), `needsAttention` (Boolean), `payloadRedacted` (Json), `occurredAt`.
- `Notification`: `clinicId`, `recipientUserId`, `type` (`REMINDER_FAILURE`), `title` (localized string in `Clinic.defaultLocale`), `payload` (`{ appointmentId, failureCode, templateName }`), `relatedEntityType` (`"reminder"`), `relatedEntityId` (`reminderId`), `dedupeKey`, `status` (`OPEN`). Unique `(clinicId, dedupeKey)`.
- `AuditLog`: append only; `clinicId`, `actorUserId` (nullable, explicitly `null` for `JOB`/`WEBHOOK`), `actorSource` (`JOB`, `WEBHOOK`, `MANUAL`), `action`, `entityType`, `entityId`, `metadata` (zero raw PII).

**State transitions**:
- `Reminder.status`:
  - `SCHEDULED` -> `SKIPPED` (eligibility check fails before provider call, with canonical `skipReason`)
  - `SCHEDULED` -> `CANCELLED` (appointment cancelled or patient opted out via STOP before send completes)
  - `SCHEDULED` -> `SENT` -> `DELIVERED` -> `READ` (enforced atomically via conditional `updateMany` with `status: { in: lowerRanks }`)
  - `SCHEDULED` | `SENT` -> `FAILED` (permanent 4xx, exhausted retries, or async Meta `failed` status webhook; never downgrades `DELIVERED` or `READ`)
- `Appointment.status` (driven by inbound webhook via conditional `updateMany`):
  - `BOOKED` -> `CONFIRMED` on `CONFIRM_APPOINTMENT` (`statusChangeSource = WEBHOOK`, `statusChangedByUserId = null`; idempotent no op if already `CONFIRMED`)
  - `BOOKED` | `CONFIRMED` -> `CANCELLED` on `CANCEL_APPOINTMENT` (also cancels `SCHEDULED` reminders; idempotent no op if already `CANCELLED`)
  - `SEEN` | `NO_SHOW` (any button), or `CANCELLED` (on `CONFIRM_APPOINTMENT`) -> unchanged, `MessageEvent.needsAttention = true`

**API surface**:
| Endpoint | Method | Key inputs | Key outputs | Auth | Key errors |
|---|---|---|---|---|---|
| `/api/webhooks/whatsapp` | `GET` | Query: `hub.mode`, `hub.verify_token`, `hub.challenge` | Plain text `hub.challenge` (`200`) | Public (SHA256 + `timingSafeEqual` token) | `400` missing params, `403` invalid token, `500` missing env |
| `/api/webhooks/whatsapp` | `POST` | Header: `X-Hub-Signature-256`; raw Meta webhook JSON body (max 1 MB) | `{ received: true }` (`200`) | Public (HMAC SHA256 on raw bytes) | `401` missing/invalid signature, `413` body > 1 MB, `400` malformed JSON after valid signature, `500` DB error (triggers Meta retry) |
| `/api/inngest` | `GET`, `POST`, `PUT` | Inngest SDK signed function invocations (`reminders-cron`, `reminders-send`) | Inngest SDK response (`200`) | Inngest signing key | `401` invalid Inngest signature |
| `/api/appointments/[appointmentId]/reminders` | `GET` | Path: `appointmentId`; Query: `page` (opt, default `1`), `pageSize` (opt, default `20`, max `50`) | `{ reminders, events, pagination }` (reminders sorted `createdAt` desc) | Session + `appointments.reminders.read` | `401`, `403`, `404` |
| `/api/appointments/[appointmentId]/reminders/preview` | `GET` | Path: `appointmentId` | `{ templateName, templateVersion, language, bodyText, buttons: [{ id, label }], eligible, skipReason }` | Session + `appointments.reminders.read` | `401`, `403`, `404` |
| `/api/appointments/[appointmentId]/reminders/resend` | `POST` | Path: `appointmentId` | `{ reminder, status }` (`201`) | Session + `appointments.reminders.send` | `401`, `403`, `404`, `409` closed/past/ineligible, `429` cooldown active (`Retry-After`) |

**Value sourcing**:
| Action | Value produced / displayed | Source |
|---|---|---|
| Hourly reminder cron | Current Cairo hour and tomorrow's UTC bounds `[start, end)` | `getTodayCairoDateString()`, `addDaysToCairoDateString(today, 1)`, and `getCairoDayBounds(tomorrow)` from `src/server/lib/time.ts` |
| Hourly reminder cron | Eligible clinics to process | `getSystemDb().clinic.findMany({ where: { isDemo: false, whatsappPhoneNumberId: { not: null }, reminderSendHour: currentCairoHour } })` |
| Scheduled & manual reminder creation | `Reminder.scheduledFor` and `Reminder.sendDate` | `nowUtc()` for `scheduledFor`; `toClinicLocalDate(nowUtc(), clinic.timezone)` for `sendDate` |
| Template rendering & preview | `templateName`, `templateVersion`, `language`, 4 positional params, `buttons` | Code registry `appointment_reminder_v1` v`"1"`, `Patient.preferredLocale ?? Clinic.defaultLocale`; params `[Patient.fullName, Clinic.name, Doctor.displayName ?? ("العيادة" / "the clinic"), formatCairoDateTime(Appointment.startsAt, language)]`; buttons `CONFIRM_APPOINTMENT` and `CANCEL_APPOINTMENT` |
| Eligibility check | `eligible` and canonical `skipReason` | Precedence: `anonymizedAt` -> `PATIENT_ANONYMIZED`, `archivedAt` -> `PATIENT_ARCHIVED`, `messagingOptedOut` -> `OPTED_OUT`, `PhoneTombstone` via `hashPhoneForTombstone(phoneE164)` -> `PHONE_TOMBSTONED`, non `BOOKED` -> `APPOINTMENT_CANCELLED` |
| Outbound Meta API call | `to`, `phoneNumberId`, bearer token, timeout | `patient.phoneE164.replace(/^\+/, "")`, `Clinic.whatsappPhoneNumberId`, `WHATSAPP_ACCESS_TOKEN` (`getWhatsAppProviderEnv()`), `AbortSignal.timeout(10_000)` |
| Outbound `MessageEvent` | Deterministic `providerEventId` | `outbound:<reminderId>:sent` on success; `outbound:<reminderId>:failed` once on terminal failure |
| Failure notification | `title`, `relatedEntityType`, `relatedEntityId`, `payload`, `dedupeKey`, recipients | Localized title in `Clinic.defaultLocale`, `"reminder"`, `reminder.id`, `{ appointmentId, failureCode, templateName }`, `reminder_failure:<reminderId>:<recipientUserId>`, active `OWNER` and `DESK` `ClinicMembership` rows |
| Inbound webhook verification | Raw bytes & signature validity | `request.arrayBuffer()` (max 1 MB), HMAC SHA256 using `WHATSAPP_APP_SECRET` (`getWhatsAppWebhookEnv()`), prefix `sha256=` + 64 hex chars + `crypto.timingSafeEqual` |
| Inbound tenant lookup (per `change`) | `clinicId` | `getSystemDb().clinic.findUnique({ where: { whatsappPhoneNumberId: change.value.metadata.phone_number_id } })`; skip if null or `isDemo === true` |
| Inbound event deduplication | `MessageEvent.providerEventId` | Messages: `inbound:msg:<message.id>`; statuses: `inbound:status:<status.id>:<status.status>` |
| Inbound sender phone normalization | `phoneE164` | `normalizePhoneE164(message.from.startsWith("+") ? message.from : "+" + message.from)` |
| Inbound STOP detection | Whole message match | Strip Arabic diacritics (`[\u064B-\u065F\u0670]`), normalize alef (`[أإآ]` -> `ا`), strip punctuation, trim, uppercase; exact match against `STOP`, `UNSUBSCRIBE`, `الغاء`, `توقف`, `ايقاف` |
| Manual resend cooldown | `429` guard & `Retry-After` seconds | Atomic `appointment.updateMany({ where: { id, OR: [{ lastManualResendAt: null }, { lastManualResendAt: { lte: cutoff } }] }, data: { lastManualResendAt: now } })` |

**Key invariants**:
- **Single scheduled reminder per day**: the PostgreSQL partial unique index `(clinic_id, appointment_id, template_name, template_version, send_date) WHERE is_manual_resend = false` guarantees idempotency; `P2002` on insert counts as `duplicateSkipped`.
- **Create before send + atomic claim**: the `Reminder` row is committed as `SCHEDULED` before calling the provider; `reminders/send` atomically increments `attemptCount` via conditional `updateMany` (`where: { id, status: "SCHEDULED", attemptCount: expectedAttempt }`) before dispatching.
- **No transaction abort on duplicate webhook**: each inbound event runs in its own transaction and inserts `MessageEvent` with `createMany({ skipDuplicates: true })`, returning early when `count === 0`.
- **Zero PII in logs, Inngest, and audit metadata**: Inngest event payloads carry only opaque UUIDs (`clinicId`, `reminderId`, `appointmentId`); `src/server/lib/logger.ts` `REDACT_PATHS` is extended with WhatsApp fields (`phoneE164`, `from`, `to`, `wa_id`, `replyText`, `x-hub-signature-256`, `accessToken`, `verifyToken`, `appSecret`); `MessageEvent.payloadRedacted` stores only `{ messageType, buttonId, metaStatus, errorCode, metaTimestamp }`.
- **Strict tenant isolation & safe system actor**: webhooks bind `getTenantDb({ clinicId, userId: "system", role: "OPERATOR" })` per `change` and always write explicit `null` for `actorUserId`, `recordedByUserId`, and `statusChangedByUserId` (never copying `ctx.userId`, which would violate composite FKs to `clinic_memberships`).
- **No demo leakage**: `isDemo = true` clinics are excluded from scheduled cron queries and ignored in inbound webhooks.

**Security model**:
- **Compliance scope**: Egyptian Personal Data Protection Law No. 151 of 2020 (administrative appointment reminders only, zero clinical data, immediate opt out honoring, minimal PII retention).
- **Webhook authentication**: `GET` uses SHA256 + `crypto.timingSafeEqual` on `hub.verify_token`; `POST` enforces a 1 MB raw body limit and verifies `X-Hub-Signature-256` on raw bytes before JSON parsing (`401` on failure, zero payload logged).
- **Inngest authentication**: `/api/inngest` verifies Inngest request signatures via `INNGEST_SIGNING_KEY` in production.
- **Staff authorization**: `GET .../reminders` and `/preview` require `appointments.reminders.read`; `POST .../resend` requires `appointments.reminders.send` (both granted to `OWNER`, `OPERATOR`, and `DESK` by default in Spec `0004`).
- **Auditability**: every scheduled batch summary, manual resend, webhook appointment transition, and STOP opt out writes an `AuditLog` entry with `actorSource` (`JOB`, `WEBHOOK`, or `MANUAL`), `actorUserId` (`null` for `JOB`/`WEBHOOK`), and redacted metadata.

**Configuration required**:
- `WHATSAPP_PROVIDER_MODE`: `"mock"` (default in dev/test) or `"meta"` (staging/production).
- `WHATSAPP_ACCESS_TOKEN`: Meta Cloud API system user bearer token (required only when `WHATSAPP_PROVIDER_MODE === "meta"` via `getWhatsAppProviderEnv()`).
- `WHATSAPP_API_VERSION`: Meta Graph API version matching `/^v\d+\.\d+$/` (default `"v21.0"`).
- `WHATSAPP_APP_SECRET`: Meta App Secret for `X-Hub-Signature-256` HMAC verification (validated lazily via `getWhatsAppWebhookEnv()`, fail closed `500` if missing at runtime).
- `WHATSAPP_WEBHOOK_VERIFY_TOKEN`: Shared token for Meta `GET` webhook challenge verification (validated lazily via `getWhatsAppWebhookEnv()`).
- `INNGEST_EVENT_KEY`: Inngest event publishing key (required in production when sending events).
- `INNGEST_SIGNING_KEY`: Inngest webhook signing key for `/api/inngest` (required in production).

**Critical test scenarios**:
- Happy path (scheduled batch + idempotency): run cron for tomorrow's `BOOKED` appointments -> sends once per appointment via Mock adapter, stores `providerMessageId` and `MessageEvent(SENT)`, reconciles early status receipt if present; re run cron -> `enqueued: 0, duplicateSkipped: N` with zero extra `Reminder` rows, verifies **AC-1**, **AC-3**.
- Eligibility & opt out skip: opted out, archived, anonymized, and tombstoned patients -> scheduled run marks `SKIPPED` with canonical `skipReason` and never calls provider, verifies **AC-2**.
- Retry & failure notification: Mock adapter returns `503` twice then `200` -> retries on same `Reminder` row (`attemptCount = 3`) and succeeds; permanent `400` -> fails immediately (`FAILED`, `META_...` or `HTTP_400`), writes one `MessageEvent(FAILED)`, and creates deduplicated `REMINDER_FAILURE` notifications, verifies **AC-4**.
- Webhook security: missing, wrong length, or tampered `X-Hub-Signature-256` `POST` -> `401` (never `500`), zero DB writes; body > 1 MB -> `413`; `GET` challenge valid vs invalid token -> `200` vs `403`, verifies **AC-5**.
- Webhook deduplication & button transitions: replay signed Confirm webhook twice -> `createMany({ skipDuplicates: true })` stores one `MessageEvent` without aborting tx, appointment moves `BOOKED -> CONFIRMED`; Cancel moves `BOOKED`/`CONFIRMED` to `CANCELLED` and cancels `SCHEDULED` reminders (second Cancel is idempotent no op); unknown `context.id` -> unmatched with `needsAttention = false`; Confirm on `CANCELLED`/`SEEN` -> unchanged with `needsAttention = true`, verifies **AC-6**.
- STOP normalization, free text, and out of order receipts: standalone `"الغاء"` (no hamza), `"توقف!"`, or `"STOP"` with Meta `from: "201012345678"` -> sets `messagingOptedOut = true`, appends `PatientConsent(granted=false, recordedByUserId=null)`, cancels `SCHEDULED` reminders, no `PhoneTombstone`, blocks next send; normal sentence `"أريد إلغاء موعدي"` -> stored as `TEXT_REPLY` with `needsAttention = true` (not STOP); `read` followed by `delivered` -> `Reminder.status` stays `READ`, verifies **AC-7**.
- Staff APIs, preview, and manual resend cooldown: preview returns exact AR/EN wording and `buttons: [{ id, label }]`; simultaneous or repeat manual resend within 60 minutes -> first succeeds (`201`), second returns `429` with `Retry-After`; closed/past/opted out appointment -> `409`; unauthorized role -> `403`; cross clinic `appointmentId` -> `404`, verifies **AC-8**.

## Build plan

Ordered for ClinicFlow's **Skateboard** approach: stand up the env/error/template/provider layer first, then wire the scheduled Inngest loop and signed webhook loop end to end, then expose staff preview and manual resend APIs, finishing with comprehensive integration tests. Zero Prisma migrations are needed.

1. Extend `src/server/lib/env.ts` with split lazy validators (`getWhatsAppProviderEnv()`, `getWhatsAppWebhookEnv()`, `getInngestEnv()`), add `RateLimitError` (`429` with `retryAfterSeconds`) to `src/server/lib/errors.ts` and `src/server/lib/http.ts`, extend `REDACT_PATHS` in `src/server/lib/logger.ts`, add `src/server/lib/whatsapp-templates.ts` (versioned AR/EN `appointment_reminder_v1` copy, Cairo formatting, and whole message STOP normalizer with alef/diacritic stripping), and implement `src/server/integrations/whatsapp/` (`WhatsAppProvider`, native `fetch` Meta Cloud API adapter with 10s timeout and `+` stripping, and Mock adapter), satisfies **AC-3**, **AC-5**, **AC-7**, **AC-8**.
2. Implement `src/server/services/reminder.service.ts` reusing `src/server/lib/time.ts` Cairo day helpers for tomorrow's window, deterministic eligibility checks (`skipReason` codes + `PhoneTombstone` HMAC lookup), idempotent `Reminder` creation before send, atomic `attemptCount` claim + single reminder dispatch, early status reconciliation after `providerMessageId` commit, `TransientProviderError` vs `PermanentProviderError` classification, deduplicated `REMINDER_FAILURE` notification creation, and zero PII `AuditLog` entries, satisfies **AC-1**, **AC-2**, **AC-3**, **AC-4**.
3. Install `inngest`, create `src/server/inngest/client.ts` and `src/server/inngest/functions/reminders.ts` (hourly `TZ=Africa/Cairo 0 * * * *` cron matching `Clinic.reminderSendHour` with `isDemo = false` guard, opaque ID fan out, and `reminders/send` with `retries: 2`), and expose `src/app/api/inngest/route.ts`, satisfies **AC-1**, **AC-4**.
4. Implement `src/server/services/whatsapp-webhook.service.ts` (raw byte HMAC SHA256 verification, SHA256 `timingSafeEqual` token check, per `change` `clinicId` resolution, per event transactions with `messageEvent.createMany({ skipDuplicates: true })`, `+` prepending for Meta `message.from`, strict `context.id` Confirm/Cancel atomic transitions, standalone STOP opt out + scheduled reminder cancellation, free text capture, and monotonic status progression) and expose `GET`/`POST` in `src/app/api/webhooks/whatsapp/route.ts` with 1 MB body cap, satisfies **AC-5**, **AC-6**, **AC-7**.
5. Expose authenticated staff endpoints `GET /api/appointments/[appointmentId]/reminders/route.ts`, `GET /api/appointments/[appointmentId]/reminders/preview/route.ts`, and `POST /api/appointments/[appointmentId]/reminders/resend/route.ts` with `withApiAuth()`, pagination, atomic 1 hour `lastManualResendAt` cooldown (`429` + `Retry-After`), synchronous dispatch, and audit logging, satisfies **AC-8**.
6. Write Vitest unit and PostgreSQL integration tests covering template rendering, Arabic/English STOP normalization, raw byte HMAC signature verification, idempotent batch runs, retry/permanent failure notifications, duplicate and out of order webhooks, concurrent resend cooldown, tenant isolation, and zero PII log redaction, satisfies **AC-1**, **AC-2**, **AC-3**, **AC-4**, **AC-5**, **AC-6**, **AC-7**, **AC-8**.

## Consequences

**Positive**:
- Zero database migration risk because every table, composite foreign key, and partial unique index from Spec `0002` is reused directly.
- Full end to end local development and automated testing work offline through the Mock provider adapter without needing a live Meta Business account.
- Synchronous per event webhook processing meets the 5 second SLA while keeping all patient reply text and phone numbers completely out of Inngest event payloads.
- Strict raw byte HMAC verification, `createMany({ skipDuplicates: true })`, atomic `updateMany` state guards, and mandatory `AuditLog` entries satisfy GA security rigor and Egyptian Law 151 of 2020 readiness.

**Negative / tradeoffs**:
- Meta's `/messages` API has no outbound idempotency key header, so if Meta accepts a request and the HTTP connection times out before returning `200`, an Inngest retry has a narrow at least once delivery window (mitigated by persisting `providerMessageId` immediately on `200` and using a 10 second timeout).
- Global `WHATSAPP_ACCESS_TOKEN` assumes pilot clinics share one Meta System User token (with distinct `whatsappPhoneNumberId` values); onboarding a clinic under a separate Meta Business portfolio later will require per clinic encrypted token storage.
- Template wording updates require a small code deployment alongside Meta Business Manager approval rather than live admin UI editing.

**Neutral**:
- Adds `inngest` as a runtime dependency and requires running the Inngest Dev Server alongside `pnpm dev` when testing scheduled cron triggers locally.
- Audit logs for scheduled batches, manual resends, webhook transitions, and STOP opt outs are mandatory and cannot be disabled.

## Follow-up

- [ ] Register and approve the exact Arabic (`AR`) and English (`EN`) `appointment_reminder_v1` templates with `CONFIRM_APPOINTMENT` and `CANCEL_APPOINTMENT` quick reply buttons in Meta Business Manager before switching `WHATSAPP_PROVIDER_MODE` to `"meta"` in staging or production.
- [ ] In Feature 8 (Desk screen & reminder measurement), wire the Desk UI to `GET /api/appointments/[appointmentId]/reminders/preview`, `POST /api/appointments/[appointmentId]/reminders/resend`, `MessageEvent.needsAttention` resolution, and `REMINDER_FAILURE` notifications.
- [ ] If a future pilot clinic requires its own separate Meta Business app token, design per clinic KMS/envelope encrypted credentials in a small enhancement spec.
