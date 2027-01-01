# 0005. Verification checklist: WhatsApp reminders and webhook loop

Use this checklist during `/check verify` after `/develop` completes Feature 7.

## 1. Environment and provider wiring
- Confirm `pnpm build` passes with zero WhatsApp or Inngest secrets set in the environment (lazy env validation in `src/server/lib/env.ts`).
- Confirm `WHATSAPP_PROVIDER_MODE=mock` runs cleanly in local dev and automated tests without making outbound HTTP calls.

## 2. Scheduled batch and idempotency (AC-1, AC-2, AC-3)
- Seed or import tomorrow's `BOOKED` appointments in `Africa/Cairo` for a non demo clinic with `whatsappPhoneNumberId` set, plus one `CANCELLED` appointment, one opted out patient, one archived patient, and one tombstoned phone number.
- Trigger the scheduled reminder job once: confirm one `Reminder` (`SENT`) and one outbound `MessageEvent` (`SENT`) per eligible `BOOKED` appointment, `SKIPPED` with `skipReason` for ineligible patients, and zero reminders for `CANCELLED` appointments or `isDemo = true` clinics.
- Trigger the scheduled reminder job a second time: confirm `"0 sent, N skipped"` and zero new `Reminder` or outbound `MessageEvent` rows.

## 3. Bounded retries and failure notifications (AC-4)
- Configure the Mock adapter to return transient `503` twice then `200`: confirm retries stay on the same `Reminder` row (`attemptCount = 3`) and finish `SENT`.
- Configure the Mock adapter to return permanent `400` (for example invalid template): confirm immediate `FAILED` without extra retries, `failureCode` recorded, outbound `MessageEvent(FAILED)` written, and deduplicated `REMINDER_FAILURE` `Notification` rows created for active `OWNER` and `DESK` members.

## 4. Webhook security and verification (AC-5)
- Send `GET /api/webhooks/whatsapp` with matching `hub.verify_token` -> expect `200` with plain text `hub.challenge`; send mismatched token -> expect `403`.
- Send `POST /api/webhooks/whatsapp` with missing, wrong length, or tampered `X-Hub-Signature-256` -> expect `401` (never `500`), zero `MessageEvent` rows inserted, and zero payload bytes in Pino logs.
- Send a `POST /api/webhooks/whatsapp` payload larger than 1 MB -> expect `413`.

## 5. Inbound replies, STOP opt out, and monotonic statuses (AC-6, AC-7)
- Send a signed Confirm (`CONFIRM_APPOINTMENT`) button webhook twice for the same `providerEventId` -> expect `200` both times, one `MessageEvent` row (via `createMany({ skipDuplicates: true })`), and `Appointment.status = CONFIRMED` with `statusChangeSource = WEBHOOK` and `statusChangedByUserId = null`.
- Send a signed Cancel (`CANCEL_APPOINTMENT`) button webhook -> expect `Appointment.status = CANCELLED` and any `SCHEDULED` reminders for that appointment updated to `CANCELLED`; replay Cancel on already `CANCELLED` -> expect idempotent no op (`needsAttention = false`).
- Send a signed button webhook for an unknown `providerMessageId` -> expect `200`, unmatched `MessageEvent` stored with `needsAttention = false`, and zero appointment changes.
- Send a signed Confirm webhook for an already `CANCELLED` or `SEEN` appointment -> expect appointment status unchanged and `MessageEvent.needsAttention = true`.
- Send a signed standalone Arabic `"الغاء"` (no hamza), `"توقف!"`, or English `"STOP"` text webhook with Meta `from: "201012345678"` (no leading `+`) -> expect `Patient.messagingOptedOut = true`, `PatientConsent(APPOINTMENT_ADMIN, granted=false, WHATSAPP_STOP, recordedByUserId=null)` appended, `SCHEDULED` reminders cancelled, no `PhoneTombstone` row created, and subsequent reminder send skipped.
- Send a signed sentence containing `"أريد إلغاء موعدي"` -> expect `TEXT_REPLY` with verbatim `replyText` and `needsAttention = true` (not treated as STOP).
- Send a signed `read` status webhook followed by a `delivered` status webhook -> expect both `MessageEvent` rows stored (`inbound:status:<id>:<status>`) and `Reminder.status` remaining `READ`.

## 6. Staff reminder APIs, preview, and manual resend (AC-8)
- Call `GET /api/appointments/[appointmentId]/reminders` and `/preview` as `DESK` -> expect `200`, reminders paginated newest first, and exact filled Arabic/English template wording with `buttons: [{ id, label }]` and `Africa/Cairo` 12 hour time.
- Call `POST /api/appointments/[appointmentId]/reminders/resend` -> expect `201` on first call, `429` with `Retry-After` on immediate second call within 60 minutes, `409` for opted out, past, or closed appointments, `404` for another clinic's appointment, and an `AuditLog` entry with zero raw PII.
