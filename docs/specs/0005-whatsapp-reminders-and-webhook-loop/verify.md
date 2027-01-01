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

## Commands and value sourcing verification (added after /develop)
- [ ] `pnpm test` -> all 58 unit tests pass (template rendering, Cairo 12 hour formatting, doctor fallback `"العيادة"` / `"the clinic"`, Arabic and English STOP normalization, raw byte HMAC verification, Meta provider error classification, and Pino PII redaction) -> AC-3, AC-5, AC-7
- [ ] `pnpm test:integration -- src/server/services/__tests__/whatsapp-reminders.integration.test.ts` -> all 4 PostgreSQL integration suites pass -> AC-1 through AC-8
- [ ] `pnpm lint && pnpm typecheck && pnpm build` -> passes with zero errors and zero WhatsApp or Inngest secrets set -> AC-1, AC-3, AC-5
- [ ] Value sourcing: vary clinic `reminderSendHour` and `isDemo = true` -> cron selects only non demo clinics matching the current `Africa/Cairo` hour -> AC-1
- [ ] Value sourcing: vary `Patient.preferredLocale` (`AR` vs `EN`) and null `Doctor` -> preview and outbound template use patient locale (falling back to `Clinic.defaultLocale`) and `"العيادة"` or `"the clinic"` -> AC-3, AC-8
- [ ] Value sourcing: trigger manual resend twice within 60 minutes -> atomic `Appointment.lastManualResendAt` guard returns `201` then `429` with `Retry-After` seconds -> AC-8

## Acceptance criteria coverage
- AC-1: hourly Cairo cron, demo clinic exclusion, duplicate protection -> covered by integration test 1 and cron value sourcing check
- AC-2: deterministic eligibility precedence and `PhoneTombstone` HMAC skip -> covered by integration test 1
- AC-3: versioned AR/EN template, Mock and Meta providers, early status reconciliation -> covered by unit tests and integration test 1
- AC-4: bounded retries on one `Reminder` row, permanent error failure, deduplicated `REMINDER_FAILURE` notifications -> covered by integration test 2
- AC-5: `GET` SHA256 `timingSafeEqual` challenge, `POST` 1 MB cap and raw byte `X-Hub-Signature-256` verification -> covered by unit tests and integration test 3
- AC-6: per `change` tenant lookup, per event `createMany({ skipDuplicates: true })`, strict `context.id` confirm and cancel transitions -> covered by integration test 3
- AC-7: whole message Arabic and English STOP normalization, `PatientConsent` revocation without tombstone, free text capture, monotonic status receipts -> covered by unit tests and integration test 3
- AC-8: authenticated paginated list, preview, and 1 hour cooldown manual resend with `AuditLog` -> covered by integration test 4
