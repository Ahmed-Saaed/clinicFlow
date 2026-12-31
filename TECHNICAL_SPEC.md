# Technical Specification — ClinicFlow

## 1. Proposed stack
Use the existing repository stack if already established and sound. Otherwise:
- Web: Next.js + TypeScript
- UI: Tailwind CSS + shadcn/ui or the repository's existing component system
- API: NestJS REST API (or Next.js route handlers for a deliberately smaller first deployment; do not introduce a second server without a clear reason)
- Database: PostgreSQL
- ORM: Prisma
- Background jobs: Redis + BullMQ only when asynchronous delivery/retries are needed
- Validation: Zod or class-validator, consistent with the chosen stack
- Tests: unit/integration tests plus Playwright for critical workflows
- Deployment: Docker-compatible environment with managed PostgreSQL where feasible

## 2. Architecture principles
- Multi-tenancy from day one.
- Every tenant-owned row has `clinic_id`.
- Tenant context is derived from authenticated membership, never trusted from arbitrary request input.
- Enforce authorization in service/API layer and, where practical, reinforce with database constraints or row-level security.
- Use explicit service boundaries for patient operations, appointments, follow-ups, materials, price observations, and notifications.
- Use database transactions for creating a price observation and its corresponding alert events.
- Keep notification delivery separate from notification creation.
- Do not store clinical data.

## 3. Core entities

### Clinic
- id
- name
- default_currency
- timezone
- locale
- created_at, updated_at

### User
- id
- email / phone / authentication identifier
- display_name
- status
- created_at, updated_at

### ClinicMembership
- id
- clinic_id
- user_id
- role
- permissions
- notification_preferences
- unique(clinic_id, user_id)

### Patient
- id
- clinic_id
- name
- phone
- notes (operational only)
- created_at, updated_at, archived_at

### Enquiry
- id
- clinic_id
- patient_id
- source
- status
- assigned_user_id
- created_at, updated_at

### PatientInteraction
- id
- clinic_id
- patient_id
- enquiry_id (nullable)
- interaction_type
- summary (operational only)
- occurred_at
- created_by_user_id

### Doctor
- id
- clinic_id
- display_name
- active

### Appointment
- id
- clinic_id
- patient_id
- doctor_id
- starts_at
- ends_at
- status
- operational_notes
- created_at, updated_at

### Reminder
- id
- clinic_id
- appointment_id
- patient_id
- template_name
- template_version
- language (`ar` | `en`)
- scheduled_for (UTC)
- send_date (clinic-local date, used for the uniqueness rule)
- sent_at (nullable)
- provider_message_id (nullable, unique)
- status (`SCHEDULED` | `SENT` | `FAILED` | `CANCELLED` | `SKIPPED`)
- failure_code (nullable)
- created_at, updated_at
- unique(clinic_id, appointment_id, template_name, template_version, send_date)

### MessageEvent
- id
- clinic_id
- reminder_id (nullable)
- direction (`OUTBOUND` | `INBOUND`)
- provider_message_id (indexed)
- provider_event_id (unique; the provider message id plus the event type)
- event_type (`SENT` | `DELIVERED` | `READ` | `FAILED` | `BUTTON_REPLY` | `TEXT_REPLY`)
- payload (redacted; never holds clinical text)
- occurred_at
- created_at

One row per outbound and inbound WhatsApp event. The unique `provider_event_id` is what makes a retried delivery safe: the constraint, not the handler, is the guarantee.

### FollowUpTask
- id
- clinic_id
- patient_id (nullable)
- appointment_id (nullable)
- assigned_user_id
- title
- due_at
- status
- outcome
- created_at, updated_at, completed_at

### Material
- id
- clinic_id
- name
- category (nullable)
- unit
- notes (nullable)
- active
- created_at, updated_at

### Supplier
- id
- clinic_id
- name
- contact_details (optional; avoid collecting unnecessary personal data)
- active
- created_at, updated_at

### MaterialPriceObservation
- id
- clinic_id
- material_id
- supplier_id
- unit_price_minor (integer)
- currency_code (ISO 4217)
- observed_at
- source_reference (optional; e.g. quote/invoice reference, not an uploaded document in MVP)
- notes (optional)
- created_by_user_id
- created_at

Price observations are append-only in normal product flows. Corrections should be represented by a new observation or an audited correction operation, not silent mutation.

### MaterialPriceAlertRule
- id
- clinic_id
- material_id (nullable for clinic-wide default)
- direction (`INCREASE`; optionally `DECREASE`)
- threshold_percent (decimal with bounded precision)
- enabled
- created_at, updated_at

### Notification
- id
- clinic_id
- recipient_user_id
- type
- title
- body / structured payload
- related_entity_type
- related_entity_id
- dedupe_key (unique)
- read_at
- created_at

### Insurer
- id
- clinic_id
- name
- contact_channel
- portal_url (nullable)
- default_turnaround_hours
- active
- created_at, updated_at

### ApprovalRequest
- id
- clinic_id
- patient_id
- insurer_id
- service_code (the insurer's own code, not a clinical description)
- requested_at
- promised_turnaround_hours (defaulted from the insurer record)
- reference (nullable; the insurer's own reference)
- status (`REQUESTED` | `CHASING` | `APPROVED` | `REJECTED` | `ABANDONED`)
- next_chase_at (nullable)
- closed_at (nullable), closed_by_user_id (nullable), close_reason (nullable)
- created_at, updated_at

No column in `ApprovalRequest` accepts free clinical text, a diagnosis, a procedure description or an attachment. The clinical justification stays in the clinic's own system and is submitted by the clinic in the insurer's portal.

### AuditLog
- id
- clinic_id
- actor_user_id
- action
- entity_type
- entity_id
- metadata (redacted, non-sensitive)
- created_at

## 4. Material price comparison logic
For each new observation:
1. Verify authenticated user belongs to the clinic and has `materials.price.write`.
2. Verify material and supplier belong to the same clinic.
3. Validate price is non-negative and currency is supported/configured.
4. Find the most recent earlier observation for the same `(clinic_id, material_id, supplier_id, currency_code)`, ordered by `observed_at`, then `created_at`.
5. Persist the new observation.
6. If there is no previous observation, do not create a price-change alert.
7. Compute:
   - `absolute_change_minor = new_price_minor - old_price_minor`
   - `percentage_change = (new - old) / old * 100`
8. Handle `old_price_minor = 0` explicitly: do not divide by zero; do not generate percentage-based alert. Show the absolute change and mark percentage as unavailable.
9. Evaluate enabled rule(s) matching the material-specific rule first, otherwise clinic default.
10. If threshold is met, create one notification per eligible recipient with a deterministic dedupe key based on observation ID, rule ID, and recipient ID.
11. Commit observation and notification records transactionally. Dispatch external delivery asynchronously only after commit if external delivery exists.

Concurrency: use a transaction and appropriate locking/unique constraints so simultaneous observations cannot create inconsistent comparisons or duplicate notifications.

## 5. Permissions
Suggested permissions:
- `patients.read`, `patients.write`
- `appointments.read`, `appointments.write`
- `followups.read`, `followups.write`
- `materials.read`
- `materials.write`
- `materials.price.read`
- `materials.price.write`
- `materials.alerts.manage`
- `notifications.read`, `notifications.manage`
- `appointments.reminders.read`, `appointments.reminders.send`
- `approvals.read`, `approvals.write`, `approvals.chase`
- `insurers.manage`

Default:
- Owner: all permissions.
- Manager: owner-configured operational and materials permissions.
- Receptionist: patient/appointment/follow-up permissions; material permissions off by default.
- Doctor: appointment read permissions as configured; no automatic access to material prices.

Never rely solely on frontend visibility to enforce these permissions.

## 6. API outline
Use the repository's conventions and naming style. Example REST resources:
- `GET/POST /materials`
- `GET/PATCH /materials/:id`
- `GET /materials/:id/prices`
- `POST /materials/:id/prices`
- `GET/POST /suppliers`
- `GET/POST /material-price-alert-rules`
- `GET /notifications`
- `PATCH /notifications/:id/read`
- `GET /appointments/:id/reminders`, `POST /reminders/:id/resend`
- `GET /desk/today` (appointments for today and tomorrow with reminder status)
- `GET /desk/needs-attention`
- `POST /webhooks/whatsapp`
- `GET/POST /insurers`
- `GET/POST /approval-requests`, `PATCH /approval-requests/:id/close`, `POST /approval-requests/:id/chase`
- `GET /approval-requests/chase-list`

All endpoints must derive tenant scope from authenticated membership.

## 7. UI requirements
- Materials list with latest known price and latest change indicator.
- Material detail page with chronological price history and supplier filter.
- Add price observation form.
- Alert-rule settings page or section.
- Notification inbox with unread state and deep link to price history.
- Dashboard widget for recent material-price alerts.
- Accessible forms, clear validation, empty states, loading states, and error states.
- Arabic RTL and English LTR.

## 8. Security and privacy
- Do not place patient or supplier personal data in application logs.
- Encrypt traffic in transit and use managed encryption at rest where available.
- Secure authentication, session management, CSRF protection where applicable, rate limiting, and secure secrets management.
- Audit access and changes to material price data and notification settings.
- Apply least privilege.
- Define retention/export/deletion behavior with legal review.
- Egyptian Personal Data Protection Law No. 151 of 2020 and applicable regulations require review before processing real clinic/patient data. Obtain qualified local legal advice; this spec is not a compliance certification.
- Never use real patient data in tests, seed data, demos, or AI coding tools.

## 9. Observability and reliability
- Structured logs with identifiers that do not reveal personal data.
- Track failed jobs, notification creation, notification delivery, and retry counts.
- Background jobs must be idempotent.
- Backups and restore testing required before production patient data.
- Health checks for application, database, and worker.

## 10. WhatsApp reminders, idempotency and the webhook

### Sending
- Reminders are sent from the clinic's own WhatsApp Business number through the Meta Cloud API. The clinic owns the number and the Meta business account; the application holds access, not ownership.
- Every outbound reminder is a Meta-approved template with a fixed name and version. The wording stored in the database must match the approved template exactly.
- The `Reminder` row is created before the send, and its unique key is the idempotency guarantee.
- The send path is idempotent end to end: re-running the job, retrying a failed HTTP call, or replaying a queue message must never create a second `Reminder` row or a second outbound `MessageEvent`.
- A provider error marks the reminder `FAILED` with the provider code and allows a manual retry, once per hour per appointment.

### Receiving
- `POST /webhooks/whatsapp` is the only inbound endpoint. It verifies Meta's signature header against the app secret before parsing anything. An unsigned or mismatched request is rejected with `401` and logged without the payload.
- Every inbound event is stored once. `MessageEvent.provider_event_id` is unique, so a duplicate delivery is acknowledged with `200` and changes nothing.
- Replies are matched to a reminder through the `provider_message_id` recorded at send time. A reply for an unknown message id is stored as unmatched and never applied to an appointment.
- `button:confirm` sets the appointment to `CONFIRMED`. `button:cancel` sets `CANCELLED` and cancels any scheduled reminder for that appointment. Any other text is stored as `UNHANDLED` and appears in the desk needs-attention list.
- A stop keyword closes messaging for that patient before the next send.

### Retries and duplicates
- The provider retries webhooks on a non-2xx response. The endpoint must be safe to receive the same event any number of times: the unique constraint on the event id is what guarantees it, not the handler logic.
- Outbound sends carry an idempotency key to the provider where it is supported, and the local unique constraint regardless.
- A job that finds an existing `Reminder` for the same key logs "skipped" and sends nothing.

### Time
- Reminder scheduling uses the clinic's timezone (`Africa/Cairo`) and is DST-aware. Stored timestamps are UTC.
