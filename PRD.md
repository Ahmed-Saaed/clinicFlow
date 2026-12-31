# Product Requirements Document — ClinicFlow

Requirement IDs run continuously through this document, FR-01 to FR-58.

**Product:** ClinicFlow
**Status:** Draft v0, awaiting the owner decisions in section 14
**Scope:** Four features, one clinic, fake data first
**Related docs:** `AGENT.md`, `TECHNICAL_SPEC.md`, `IMPLEMENTATION_PLAN.md`, `QA_ACCEPTANCE.md`
**Last updated:** 31 Dec 2026

---

## 1. Summary

ClinicFlow is a clinic operations product that does the chasing a small private clinic never gets round to: appointment reminders the patient confirms or cancels, recall of patients who stopped coming, material stock and the prices the clinic actually paid, and insurance pre-approvals that sit too long with an insurer.

Every feature here is administrative. None of them reads, stores or decides anything clinical.

**Product promise:** the clinic's own list, worked every day, with a number at the end of it.

---

## 2. Problem

Four failures, all clerical:

1. **No-shows.** Nobody knows the rate, so nobody feels the cost. The desk confirms by phone when it remembers.
2. **Lapsed patients.** The clinic owns hundreds of patients who came once or twice and stopped. The names are in a book or a system nobody exports from.
3. **Stock blindness.** Materials run out mid-procedure or are bought twice, and no one can say what a box actually cost last time, from which supplier.
4. **Approval limbo.** Pre-approvals sit with an insurer and nobody knows which are late. The clinic finds out when the patient is in the chair or when the payment is short.

---

## 3. Scope

Four features, in this order:

- **F1** Appointment reminders on WhatsApp with confirm and cancel, and the desk screen that shows the answers.
- **F2** Dormant patient recall.
- **F3** Material stock and price tracking with alerts.
- **F4** Insurance pre-approval chasing.

Anything not listed is out of scope (section 5).

---

## 4. Users and roles

| Role | Purpose | Surfaces | Permissions |
|---|---|---|---|
| **Owner** | Sees the money and the numbers, decides what runs. | Everything, settings, measurement | All operations, thresholds, templates, insurer records, staff |
| **Desk** (receptionist) | Works the day: confirms, cancels, chases, records stock. | Desk screen, stock, approvals | Day-to-day operations. No settings, no supplier or insurer records, no exports |
| **Operator** (you) | Runs the product for the clinic, watches failures. | Everything, logs, job status | All operations, plus job runs, message log, configuration |

**v0 has no authentication.** One clinic, one operator, fake data. Roles exist in the schema and in the UI from the first commit, and are enforced in v1 (section 13).

---

## 5. Out of scope, and why

- **Clinical data of any kind:** diagnosis, treatment plans, prescriptions, imaging, patient records, clinical notes. Not because it is hard, but because a mistake there is harm rather than inconvenience, and it is the fastest way to lose the clinic's trust.
- **Claim submission and insurer billing.** We track the approval and the clock; the claim is financial and regulated, and the clinic's own systems already do it.
- **Payments, installments and receipts.** Money movement is a different risk class and a different regulator.
- **Market prices for materials.** No source exists. A recorded price is the clinic's own observation from an invoice or a quote, and it is never presented as a market rate.
- **AI-generated patient messages.** Templates are approved by Meta and auditable; generated text is neither, and it is one more thing that can be rejected or explained to an owner.
- **Multi-clinic tenancy, subscription billing, mobile apps.** Later, after three clinics run the same job.

---

## 6. Consent and patient data

- **FR-01** Only the clinic's own patients. No purchased lists, no scraped numbers.
- **FR-02** Consent is recorded per patient per purpose: appointment administration, and marketing (recall). Each record carries source and timestamp.
- **FR-03** A stop request (STOP, إلغاء, الغاء, unsubscribe, or an equivalent reply) closes messaging for that patient permanently until they opt in again. The check runs before every send, not after.
- **FR-04** Data minimisation: name, phone, appointment times, service name, money. No clinical field anywhere in the schema.
- **FR-05** Every outbound message is logged with template name and version, provider message id, status, and the appointment or patient it belongs to. The log is exportable.
- **FR-06** Deleting a patient tombstones the number so it is never re-messaged by a later import.
- **FR-07** `clinic_id` is on every row from the first migration, and every query is scoped by it, even while there is one clinic and no auth.
- **FR-08** Phone numbers are stored in E.164 and displayed in local format.

---

## 7. Language and RTL

- **FR-09** Every screen ships Arabic (`ar`, RTL) and English (`en`, LTR) from the first commit. Retrofitting RTL is the classic mistake and it is not cheaper later.
- **FR-10** Logical CSS properties only (`margin-inline-start`, `padding-inline-end`, `text-align: start`). No `left` or `right` in layout rules.
- **FR-11** Numbers, phone numbers and times are bidi-isolated inside Arabic text, so a number never flips position in a sentence.
- **FR-12** Storage in UTC. Display in `Africa/Cairo`. Arabic shows 12-hour with ص/م, English shows 12-hour with am/pm, both with the same underlying value.
- **FR-13** Templates are per language and approved separately by Meta. One language never falls back silently to the other; a missing translation is a visible error.
- **FR-14** Directional icons mirror in RTL. Logos, checkmarks and the phone icon do not.
- **FR-15** Every feature is visually checked in both directions before it counts as done.

---

## 8. Feature 1 — Appointment reminders with confirm and cancel, and the desk screen

### 8.1 Behaviour

- **FR-16** An appointment has patient, phone, doctor, branch, start time, status (`BOOKED`, `CONFIRMED`, `CANCELLED`, `NO_SHOW`, `SEEN`), and source (`IMPORT`, `MANUAL`).
- **FR-17** A scheduled run at a configurable hour (default 18:00 `Africa/Cairo`) selects every appointment for the next working day and creates one reminder job per appointment.
- **FR-18** The reminder uses one Meta-approved utility template with variables (patient name, date, time, doctor, branch) and two quick-reply buttons: confirm and cancel.
- **FR-19** A reminder is never sent twice for the same appointment and template version. The job carries a unique key of (appointment, template name, template version) and the sender is idempotent.
- **FR-20** Replies are matched to the appointment by the provider message id recorded at send time, never by phone number alone.
- **FR-21** Confirm sets `CONFIRMED` with a timestamp. Cancel sets `CANCELLED`, records it, and suppresses any further reminder for that appointment.
- **FR-22** Any other reply is stored as `UNHANDLED` and appears in the desk's needs-attention list with the patient's words.
- **FR-23** Delivery status per message (sent, delivered, read, failed with provider code) is stored and shown on the desk screen.
- **FR-24** The desk screen lists today and tomorrow with status per appointment, a needs-attention list, and a manual resend that is idempotent and limited to one per appointment per hour.
- **FR-25** The desk can mark a no-show, which records the actor and the time and cannot be applied to a future appointment.

### 8.2 Definition of done

- Importing a CSV of 20 appointments creates exactly 20 rows; re-importing the same file creates zero duplicates (matched on clinic, phone, start time).
- Running the 18:00 job twice creates one reminder per appointment, and the second run reports "0 sent, N skipped".
- Every sent reminder stores the provider message id; a webhook for an unknown id is rejected and logged, not applied.
- A confirm reply sets `CONFIRMED` within 5 seconds of the webhook, and the desk screen shows it without a page reload.
- A cancel reply sets `CANCELLED`, removes the appointment from the pending set, and no further reminder for it is ever sent.
- A free-text reply appears in needs-attention within 5 seconds with the patient's words stored verbatim.
- A failed send shows as `FAILED` with the provider error code on the desk screen.
- Marking a no-show requires an actor and a timestamp and is refused for a future appointment.
- The measurement screen's confirmed + cancelled + no-reply counts equal the number of reminders sent for the same date range.
- A stop request from a patient sets messaging to OFF, and the next scheduled run skips that patient with a logged reason.

---

## 9. Feature 2 — Dormant patient recall

### 9.1 Behaviour

- **FR-26** A patient's last visit date is derived from completed appointments. It is never entered by hand.
- **FR-27** A dormancy rule per clinic (default: no completed visit in 180 days, with at least one completed visit before that) produces the recall list.
- **FR-28** Recall requires a recorded marketing consent for that patient. Patients without it are listed as ineligible, with the reason shown.
- **FR-29** Sends go out in batches with a per-batch cap and a per-clinic daily cap. Both are configuration, not code.
- **FR-30** One recall per patient per dormancy period. A patient who replies leaves the queue and appears in the desk's replies list.
- **FR-31** Recall messages use a marketing-category template, and the UI must say so. It must never describe them as utility.
- **FR-32** A booking made within 14 days of a recall is attributed to it, and the report states the window it used.

### 9.2 Definition of done

- On a fixture of 200 patients with known last visits, the recall list matches the expected list exactly.
- A patient without marketing consent never appears in a send batch, and the UI shows why.
- Running the batch job twice sends one message per patient.
- A reply removes the patient from the queue within one run.
- The attribution report counts only bookings within the stated window and prints that window.
- The batch screen labels the message category as marketing.

---

## 10. Feature 3 — Materials, price observations and stock alerts

### 10.1 Model

- **FR-33** **Material:** name, unit (`piece`, `box`, `ml`, `g`), optional category, archived flag.
- **FR-34** **Supplier:** name, phone, notes. A supplier needs no account anywhere.
- **FR-35** **Price observation:** material, supplier, amount in EGP minor units, the quantity and unit priced (for example 250 EGP per box of 100), observed date, source type (`INVOICE`, `QUOTE`, `RECEIPT`, `OTHER`), source reference (invoice number or file name), recorded by, recorded at.
- **FR-36** A price observation cannot be saved without supplier, amount, unit priced, observed date and source type.
- **FR-37** The product never computes, stores or displays a market price, an average across suppliers, or a trend presented as a market rate. It shows the last observation per supplier with its date and source, and how old that observation is.
- **FR-38** Stock is a movement ledger. Every change is a movement (`PURCHASE_IN`, `USE_OUT`, `COUNT_CORRECTION`, `WASTE`) with quantity delta, reason, actor and timestamp. No endpoint overwrites a quantity.
- **FR-39** On-hand quantity is a projection equal to the sum of movements. A nightly job asserts the equality and reports any drift.
- **FR-40** A threshold per material (clinic default, overridable per material) raises an alert when on-hand crosses below it.
- **FR-41** Alerts are deduplicated: at most one open alert per material. The alert closes on acknowledgement or when stock rises above the threshold, and a new alert requires a new crossing.
- **FR-42** Alerts are in-app notifications to the owner and the desk, with a daily digest for materials already below threshold.
- **FR-43** An unacknowledged alert older than 7 days escalates once, and only once.

### 10.2 Definition of done

- Saving a price without a source is rejected with a field-level error and writes no partial row.
- No screen, endpoint or export returns a price without its observed date and source type. Every call site of the price formatter includes both.
- A seeded material with three observations from two suppliers shows exactly three rows, newest first, and no total and no average.
- A `USE_OUT` of 5 against an on-hand of 3 is rejected unless the clinic has enabled negative stock, in which case it is recorded and flagged.
- Crossing the threshold twice in one run produces one alert.
- Acknowledging an alert closes it, and stock must rise above the threshold and cross again before a second alert exists.
- Deleting a material that has movements or prices is refused, and archiving is offered instead.
- The nightly projection check reports zero drift on a fixture of 100 movements.

---

## 11. Feature 4 — Insurance pre-approval chasing

### 11.1 Behaviour

- **FR-44** **Insurer:** name, contact channel, portal URL, promised turnaround hours per service class, active flag.
- **FR-45** **Approval:** clinic, patient reference, insurer, service code as the insurer defines it, requested at, promised turnaround (defaulted from the insurer record), status (`REQUESTED`, `CHASING`, `APPROVED`, `REJECTED`, `ABANDONED`), insurer reference, closed at, closed by, reason.
- **FR-46** The approval record holds no diagnosis, no clinical description and no attachment. The clinical justification stays in the clinic's own system and is submitted by the clinic in the insurer's portal.
- **FR-47** Hours waiting is computed from the requested time at read time. It is never stored.
- **FR-48** An approval past its promised turnaround appears in the chase list, sorted by hours waiting.
- **FR-49** Chasing creates at most one chase task per approval per day. Each task records channel, who was contacted, reference and outcome.
- **FR-50** Closing requires an actor and a status. `REJECTED` and `ABANDONED` require a reason.
- **FR-51** A daily summary lists approvals past turnaround, grouped by insurer.

### 11.2 Definition of done

- Creating an approval with a service code and no clinical text succeeds, and the schema has no column that accepts free clinical text.
- An approval created 30 hours ago with a 24-hour promise sorts above one created 10 hours ago with the same promise.
- Running the chase job twice in one day creates one task per approval, not two.
- Closing as `REJECTED` without a reason is refused.
- The hours-waiting figure changes when the requested time changes, and the value is not stored in any column.
- The daily summary counts per insurer match the chase list at the same moment.

---

## 12. Cross-cutting requirements

- **FR-52** Every outbound message is idempotent on (clinic, recipient, template, template version, day), except an explicit manual resend.
- **FR-53** Every state change records actor, source (`JOB`, `WEBHOOK`, `MANUAL`) and timestamp.
- **FR-54** All timestamps are stored in UTC and displayed in `Africa/Cairo`.
- **FR-55** `clinic_id` is on every row from the first migration, and every query filters on it.
- **FR-56** A job that fails logs the reason, retries with backoff a bounded number of times, then surfaces a failure on the desk screen.
- **FR-57** No secret in the repository. Provider credentials live in environment variables.
- **FR-58** The message log exports as CSV for the clinic.

---

## 13. First shape, built today

The smallest version that runs end to end on fake data, for one clinic, with no auth:

1. **Seed.** 20 fake appointments for tomorrow, Arabic names, Egyptian numbers in E.164, one approved template.
2. **Import.** CSV upload writes appointments.
3. **Send.** One scheduled command renders the template and sends through the WhatsApp Cloud API to a test recipient list.
4. **Receive.** A webhook stores replies and maps them to appointments by the message id recorded at send.
5. **Desk screen.** Today and tomorrow, status per row, needs-attention list, manual resend.
6. **Measurement screen.** Sent, confirmed, cancelled, no reply, no-shows, for a date range.

**Deliberately not in the first shape:**

- Authentication, roles and staff accounts.
- More than one clinic.
- Features 2, 3 and 4.
- Template management. Templates are created and approved in Meta's manager.
- Delivery and read receipts beyond sent and failed.
- English copy review. The strings exist from the first commit, but the first shape is Arabic-first and RTL, because that is the part that cannot be retrofitted.
- Any clinical field.

---

## 14. Open decisions

These need an answer before the first shape is called done:

1. Which template wording and category the reminder lands in. Meta decides the category from the wording.
2. Where clinic one's appointments come from: a CSV export, a paper diary typed in, or the clinic's existing system.
3. Whether the desk screen is used by the receptionist in month one, or only by you.
4. Whether a price observation can be entered from a photo of an invoice, or only typed.
5. Whether approvals are chased by message to the insurer, by phone call, or by refreshing the portal only.
