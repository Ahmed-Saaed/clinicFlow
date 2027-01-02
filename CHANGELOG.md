# Changelog

All notable changes to this project are documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- Added email and password staff authentication powered by Better Auth with PostgreSQL backed `Session`, `Account`, `Verification`, and `RateLimit` tables (see spec 0004).
- Added localized Arabic RTL and English LTR sign in (`/[locale]/sign-in`), workspace shell (`/[locale]/desk`), and clinic settings (`/[locale]/settings`) pages wired to live server session context (see spec 0004).
- Added clinic workspace APIs for active workspace context (`GET /api/workspace/context`), verified clinic switching (`POST /api/workspace/switch`), paginated staff management (`GET` and `POST /api/workspace/staff`, `PATCH /api/workspace/staff/[membershipId]`), and editable clinic settings (`PATCH /api/workspace/settings`) (see spec 0004).
- Added a concierge onboarding script (`scripts/provision-clinic.ts`) to provision a clinic workspace and its initial Owner account atomically, and seeded credential accounts for the demo Owner and Desk users in `prisma/seed.ts` (see spec 0004).
- Documented `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `BETTER_AUTH_TRUSTED_ORIGINS`, and `DEMO_USER_PASSWORD` in `.env.example` with lazy environment validation in `src/server/lib/env.ts` (see spec 0004).
- Added scheduled WhatsApp appointment reminders via an hourly `Africa/Cairo` Inngest cron (`reminders-cron`) and retryable send worker (`reminders-send`) served at `/api/inngest`, selecting non demo clinics matching the current Cairo hour for tomorrow's `BOOKED` appointments with single reminder per day idempotency (see spec 0005).
- Added versioned Arabic and English `appointment_reminder_v1` templates with Cairo 12 hour formatting and doctor fallbacks, plus a `WhatsAppProvider` boundary supporting both the Meta Cloud API over native `fetch` (10 second timeout, leading `+` stripping, transient vs permanent error classification) and an offline deterministic Mock adapter (see spec 0005).
- Added signed Meta WhatsApp Cloud API webhook handling (`GET` and `POST /api/webhooks/whatsapp`) with per event transactional deduplication (`createMany` with `skipDuplicates`), strict `context.id` Confirm and Cancel quick reply transitions, Arabic and English standalone STOP keyword opt out with `PatientConsent` revocation, verbatim free text capture for desk attention, monotonic delivery status progression (`SCHEDULED < SENT < DELIVERED < READ`), and deduplicated `REMINDER_FAILURE` notifications for active `OWNER` and `DESK` staff (see spec 0005).
- Added authenticated staff reminder APIs for paginated reminder history (`GET /api/appointments/[appointmentId]/reminders`), localized template preview and eligibility (`GET /api/appointments/[appointmentId]/reminders/preview`), and atomic 1 hour rate limited manual resend (`POST /api/appointments/[appointmentId]/reminders/resend` returning `429` with `Retry-After` during cooldown) (see spec 0005).
- Documented `WHATSAPP_PROVIDER_MODE`, `WHATSAPP_API_VERSION`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN`, `INNGEST_EVENT_KEY`, and `INNGEST_SIGNING_KEY` in `.env.example` with split lazy validators in `src/server/lib/env.ts` (see spec 0005).

### Security
- Disabled public self signup so clinic accounts can only be provisioned by an operator or created by an authenticated clinic Owner (see spec 0004).
- Enforced server side tenant isolation and role based permissions (`OWNER`, `OPERATOR`, `DESK` with explicit additive permission grants) via `withApiAuth` and `getTenantDb(ctx)`, deriving `clinicId` strictly from verified active `ClinicMembership` rows rather than client input (see spec 0004).
- Added PostgreSQL backed rate limiting on auth endpoints, CSRF and origin checks, generic sign in failure errors to prevent account enumeration, last active Owner and self deactivation guards, immediate session invalidation on staff deactivation, and redacted `AuditLog` entries for auth and workspace changes (see spec 0004).
- Enforced raw byte `X-Hub-Signature-256` HMAC SHA256 verification and a 1 MB body cap before JSON parsing on `POST /api/webhooks/whatsapp`, constant time SHA256 token verification on `GET /api/webhooks/whatsapp`, and fail closed `500` responses when webhook secrets are unconfigured (see spec 0005).
- Enforced deterministic patient messaging eligibility (`PATIENT_ANONYMIZED`, `PATIENT_ARCHIVED`, `OPTED_OUT`, and clinic scoped `PhoneTombstone` HMAC lookup) before every outbound send, excluded `isDemo = true` clinics from scheduled sends and inbound webhooks, extended Pino log redaction for WhatsApp PII and secrets, and kept Inngest event payloads restricted to opaque UUIDs (see spec 0005).
