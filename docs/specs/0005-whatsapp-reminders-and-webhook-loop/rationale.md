# 0005. Rationale: WhatsApp reminders and webhook loop

## Context

ClinicFlow's Release 1 value proposition rests on reducing missed appointments for small private clinics in Egypt through automated WhatsApp reminders where patients tap Confirm or Cancel. This feature is tagged `GA` because it crosses three high risk boundaries at once: external paid messaging through the Meta WhatsApp Cloud API, a public unauthenticated webhook endpoint exposed to the internet, and regulated patient contact data under Egyptian Personal Data Protection Law No. 151 of 2020 (strict administrative scope, zero clinical data, immediate opt out honoring, and no raw PII in logs or third party queues).

Several existing forces constrain the design. The application runs as a serverless Next.js 16 monolith on Vercel backed by Neon PostgreSQL 17 and Prisma 6, with Spec `0001` selecting Inngest for scheduled jobs and Spec `0002` already defining the `Reminder`, `MessageEvent`, `PatientConsent`, `PhoneTombstone`, `Notification`, and `AuditLog` tables with composite foreign keys and partial unique indexes. Clinics operate in `Africa/Cairo` (which observes daylight saving time), expect confirm and cancel replies to reflect within 5 seconds, and must never double message a patient if a job or webhook retries. Finally, local development and CI tests must verify the full reminder and webhook loop reliably without requiring live Meta WhatsApp credentials.

## Options considered

### Option 1: Hourly Cairo Inngest fan out with thin typed Meta Cloud API adapter and synchronous transactional webhook processing

Run an hourly `Africa/Cairo` Inngest cron that selects active non demo clinics whose `reminderSendHour` matches the current Cairo hour, creates `Reminder` rows idempotently before sending, and fans out opaque ID events to a bounded retry send function backed by a `WhatsAppProvider` interface (native `fetch` Meta client plus offline Mock adapter). Process verified Meta webhooks synchronously inside `POST /api/webhooks/whatsapp` in a single PostgreSQL transaction.

**Pros**:
- Honors per clinic `Clinic.reminderSendHour` and handles `Africa/Cairo` DST transitions cleanly without custom cron math.
- Keeps all patient phone numbers, names, and free text replies completely out of Inngest event payloads (opaque IDs only).
- Meets the 5 second webhook SLA easily while relying on PostgreSQL unique constraints (`providerEventId` and the `Reminder` partial unique index) for exact idempotency.
- Zero third party WhatsApp SDK dependency bloat and zero Prisma schema migrations required.

**Cons**:
- Webhook HTTP latency depends directly on Neon PostgreSQL transaction time (typically under 200ms, though a database outage returns 5xx and relies on Meta's retry schedule).
- Global `WHATSAPP_ACCESS_TOKEN` requires a follow up enhancement if a later clinic uses an isolated Meta Business app rather than a shared System User token.

### Option 2: Fixed 18:00 Cairo Vercel Cron with direct inline sending and a third party WhatsApp SDK

Trigger a single Vercel Cron endpoint at 18:00 Cairo time that loops through all clinics sequentially in one serverless function, calling a third party Node WhatsApp SDK inline, and processes webhooks synchronously.

**Pros**:
- Avoids installing and operating Inngest in Release 1.
- Fewer moving parts for a single tiny clinic with a handful of appointments.

**Cons**:
- Violates Spec `0001` (which chose Inngest for DST aware scheduling and bounded retries) and ignores `Clinic.reminderSendHour`.
- Serverless function timeouts and lack of per reminder retry isolation mean one slow or rate limited Meta API call can stall or fail the entire batch.
- Third party WhatsApp npm SDKs lag behind Meta Graph API versions and add unnecessary dependency maintenance for a single POST endpoint.

### Option 3: Asynchronous webhook ingestion via Inngest plus database managed templates

Verify Meta's HMAC signature in `POST /api/webhooks/whatsapp`, enqueue the inbound payload into an Inngest event for background processing, and add new database tables to store per clinic template wording and encrypted Meta tokens.

**Pros**:
- Decouples webhook HTTP `200` acknowledgement from PostgreSQL write latency during traffic spikes.
- Supports per clinic Meta tokens and runtime template edits from day one.

**Cons**:
- Pushing inbound webhook payloads into Inngest either leaks patient phone numbers and verbatim free text replies into a third party queue (violating Spec `0001`'s opaque ID rule) or requires writing the raw payload to Postgres first anyway, defeating the decoupling.
- Adds schema migrations, encryption key management, and template sync drift against Meta Business Manager before ClinicFlow even has multiple paying clinics.

## Rationale

Option 1 fits every force in Context with the smallest operational footprint. Reusing Spec `0002`'s existing tables avoids migration churn while leaning on PostgreSQL's partial unique index on `Reminder` and unique index on `MessageEvent.providerEventId` as the real idempotency guarantees rather than fragile in memory checks. Using an hourly `Africa/Cairo` Inngest cron honors `Clinic.reminderSendHour` and gives per reminder retry isolation (3 bounded attempts on `429`/`5xx`, immediate `NonRetriableError` on permanent `4xx`) while passing only opaque UUIDs in Inngest events so zero patient PII leaves the database.

Processing verified Meta webhooks synchronously inside `POST /api/webhooks/whatsapp` is the right tradeoff at Release 1 clinic volumes (tens to hundreds of appointments per day per clinic): a single indexed Prisma transaction finishes well inside Meta's timeout and the 5 second UX SLA, and if Neon is ever briefly unavailable, returning `500` lets Meta's built in webhook retry safely replay the event once Postgres recovers. Wrapping Meta's single Graph API messages endpoint in a thin typed `fetch` client behind `WhatsAppProvider` makes offline Mock testing deterministic and keeps template wording versioned in source control until Meta Business Manager approvals stabilize.
