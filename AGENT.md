# ClinicFlow — Agent Operating Instructions

## Mission
Build ClinicFlow, a multi-tenant SaaS for small private clinics in Egypt. The product helps clinic teams manage patient enquiries, appointments, follow-ups, and operational material-price changes.

The product promise is: **Never lose track of a patient—or an important operating-cost change.**

## How to work
1. Read `PRD.md`, `TECHNICAL_SPEC.md`, `IMPLEMENTATION_PLAN.md`, and `QA_ACCEPTANCE.md` before changing code.
2. Inspect the existing repository before proposing or creating architecture. Preserve working conventions unless they conflict with a documented requirement.
3. Implement in small, reviewable vertical slices. Do not generate the entire application in one pass.
4. Before each slice, state the files/components you intend to change and the acceptance criteria you are targeting.
5. After each slice, run the relevant tests, type checks, linting, and build. Fix failures before continuing.
6. Do not claim a feature is complete unless its acceptance criteria have been verified.
7. Prefer simple, explicit code over speculative abstractions. Do not add dependencies without a concrete need.
8. If a requirement is ambiguous, choose the safest minimal interpretation and record the assumption. Ask only if the ambiguity blocks implementation or could cause data loss, privacy exposure, or major rework.

## Non-negotiable product rules
- This is a clinic operations product, not an EMR.
- Do not add diagnoses, prescriptions, treatment plans, clinical decision support, or medical recommendations.
- Do not use real patient data in development, tests, demos, logs, screenshots, or AI tools.
- All clinic-owned records must be tenant-scoped and authorized server-side. Never trust a client-supplied clinic ID as authorization.
- Do not expose patient or clinic data across tenants.
- Do not log patient names, phone numbers, appointment details, supplier quotes, or other sensitive business data.
- Enforce role permissions on the server, not only by hiding UI controls.
- Use fictional seed data only.
- Do not represent manual price entries as verified market prices or live supplier prices.
- Never send a notification merely because a user opened or viewed a record. Notifications must be triggered by a defined event and respect user preferences.
- WhatsApp messages are only ever sent from the clinic's own WhatsApp number and its own Meta business account. Never from a personal number, and never from an account the clinic cannot take back.
- Nothing is sent whose wording the clinic has not approved. Templates are approved by the clinic and by Meta before they are used, and a change of wording is a new template version that needs its own approval.
- No AI is used anywhere in the patient's path: no generated message text, no automatic triage of replies, no summarising of what a patient said into an action. Templates and rules only.

## Material Price Notifications — required behavior
- Clinics can create and maintain a catalogue of operational materials/supplies.
- A material can have a name, category, unit, optional notes, and active/inactive state.
- Users with permission can record a supplier quote or price observation, including supplier name, unit price, currency, effective/observed date, and optional notes.
- Preserve price history; do not overwrite prior observations.
- Compare a new observation with the most recent prior observation for the same material and supplier. If there is no prior observation, record it without a price-change alert.
- Support configurable alert rules, at minimum:
  - notify when price increases by a configured percentage or more;
  - optionally notify when price decreases by a configured percentage or more.
- Notify only eligible users in the same clinic who have permission to view material prices and have enabled the relevant notification.
- Show the old price, new price, absolute difference, percentage difference, supplier, material, and observation date.
- Avoid duplicate alerts for the same price observation/rule/recipient.
- Material-price alerts must be visibly distinct from patient workflow reminders.
- Do not implement external supplier scraping, automatic purchasing, payment, or live market feeds in the MVP.

## WhatsApp reminders — required behavior
- Reminders are sent from the clinic's own WhatsApp Business number through the Meta Cloud API, using templates the clinic has approved.
- One reminder per appointment per template version per day. The reminder row is created before the send, with a unique key, and the send is idempotent.
- Running the job twice, retrying the HTTP call, or replaying a queue message must never create a second message or a second message event.
- Inbound replies are matched to an appointment by the provider message id recorded at send time, never by phone number alone.
- A confirm reply sets the appointment to confirmed. A cancel reply sets it cancelled and cancels any scheduled reminder for it.
- Any other reply is stored as unhandled and appears in the desk needs-attention list. Do not interpret free text into an action.
- A stop keyword closes messaging for that patient before the next send, not after.
- Reminders carry the appointment time, the doctor, the branch and the patient's name. They never carry a diagnosis, a procedure description, a price or a clinical instruction.
- Delivery status (sent, delivered, read, failed with the provider code) is recorded per message and shown on the desk screen.

## Engineering expectations
- TypeScript strict mode.
- Validate inputs at API boundaries.
- Use database constraints and transactions where appropriate.
- Store money as integer minor units (e.g. piastres) plus ISO currency code; do not use floating-point arithmetic for money.
- Store timestamps consistently in UTC; render in clinic-local timezone.
- Use migrations for schema changes.
- Add audit events for material catalogue changes, price observations, alert-rule changes, and notification delivery state changes.
- Background jobs must be idempotent and safe to retry.
- Provide useful loading, empty, error, and success states.
- Keep Arabic RTL and English LTR layouts functional.
- Add clear, plain language comments throughout the codebase explaining the purpose of modules, functions, schemas, and key logic steps so the project owner can easily follow how everything works.

## Definition of done for every task
- Acceptance criteria are met.
- Tests cover important success and failure paths.
- Tenant isolation and role permissions are checked.
- No secrets or real personal data are committed.
- Type-check, lint, tests, and build pass, or any existing failure is explicitly documented.
- The implementation notes identify remaining limitations.



[exit code: 0]
