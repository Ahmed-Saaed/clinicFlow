# QA and Acceptance Criteria — ClinicFlow

Acceptance test IDs run continuously through this document, QA-01 to QA-76.

## 1. Global release checks
- [ ] **QA-01** TypeScript type-check passes.
- [ ] **QA-02** Lint passes.
- [ ] **QA-03** Unit and integration tests pass.
- [ ] **QA-04** Production build passes.
- [ ] **QA-05** Critical end-to-end tests pass.
- [ ] **QA-06** No secrets, tokens, or real personal data in repository.
- [ ] **QA-07** No tenant data leakage in API or UI.
- [ ] **QA-08** Arabic RTL and English LTR layouts checked.
- [ ] **QA-09** Loading, empty, validation, permission-denied, and server-error states exist.
- [ ] **QA-10** Database migrations are reversible or have a documented recovery strategy.

## 2. Tenant isolation
- [ ] **QA-11** User from Clinic A cannot read Clinic B records by changing an ID in a request.
- [ ] **QA-12** User from Clinic A cannot create a price observation against Clinic B's material or supplier.
- [ ] **QA-13** All list, detail, update, and delete operations are tenant-scoped.
- [ ] **QA-14** Background jobs preserve tenant scope.
- [ ] **QA-15** Notification recipients belong to the same clinic as the notification.

## 3. Patient enquiry workflow
- [ ] **QA-16** Authorized staff can create a patient/enquiry.
- [ ] **QA-17** Required fields are validated.
- [ ] **QA-18** Enquiry status changes are persisted and visible.
- [ ] **QA-19** Assignment to staff is supported.
- [ ] **QA-20** Interaction history is recorded.
- [ ] **QA-21** Search does not reveal records from another clinic.
- [ ] **QA-22** No clinical diagnosis or prescription fields are present.

## 4. Appointment and follow-up workflow
- [ ] **QA-23** Authorized staff can create, edit, reschedule, and cancel appointments.
- [ ] **QA-24** Appointment status can be updated to attended or no-show.
- [ ] **QA-25** Staff can create, assign, complete, and review follow-up tasks.
- [ ] **QA-26** Due and overdue tasks appear in the action queue.
- [ ] **QA-27** Timezone display is correct for the clinic.
- [ ] **QA-28** Invalid date ranges and conflicting data are handled clearly.

## 5. Material catalogue
- [ ] **QA-29** Authorized user can create and edit a material.
- [ ] **QA-30** Material name and unit are required.
- [ ] **QA-31** Authorized user can create and edit supplier records.
- [ ] **QA-32** Inactive materials/suppliers are not offered for new observations unless explicitly allowed.
- [ ] **QA-33** Unauthorized user cannot read or modify material records.

## 6. Price observations and calculations
- [ ] **QA-34** Price is stored as integer minor units with currency code.
- [ ] **QA-35** Negative prices are rejected.
- [ ] **QA-36** First observation is saved and does not trigger a change alert.
- [ ] **QA-37** New observation is compared only with the latest earlier observation for the same clinic, material, supplier, and currency.
- [ ] **QA-38** Historical observations remain available and are not silently overwritten.
- [ ] **QA-39** Absolute and percentage changes are correct.
- [ ] **QA-40** Old price of zero does not cause division-by-zero or invalid percentage.
- [ ] **QA-41** Different suppliers are compared independently.
- [ ] **QA-42** Different currencies are not compared as if equivalent.
- [ ] **QA-43** Observed/effective date and creation date are handled consistently.

## 7. Price alert rules and notifications
- [ ] **QA-44** Owner/authorized manager can configure a threshold.
- [ ] **QA-45** A price increase below threshold creates no alert.
- [ ] **QA-46** A price increase equal to or above threshold creates an alert.
- [ ] **QA-47** A material-specific rule takes precedence over clinic default if implemented.
- [ ] **QA-48** Only eligible same-clinic recipients receive alerts.
- [ ] **QA-49** User without price-read permission receives no price details.
- [ ] **QA-50** Duplicate submission or job retry does not create duplicate notifications.
- [ ] **QA-51** Notification includes material, supplier, old price, new price, absolute change, percentage change, and date.
- [ ] **QA-52** User can mark notification as read.
- [ ] **QA-53** Notification deep link opens the relevant price history.
- [ ] **QA-54** Notification creation and audit event are transactionally consistent.
- [ ] **QA-55** Notification failures are observable and safely retryable if external delivery is later added.

## 8. Critical end-to-end scenarios

### Scenario A — Patient journey
1. Receptionist signs in.
2. Creates a new enquiry with fictional data.
3. Assigns it to a staff member.
4. Books an appointment.
5. Marks appointment as no-show.
6. Creates a follow-up task.
7. Completes the task and records an outcome.
8. Verifies the timeline and action queue.

### Scenario B — Material price increase
1. Owner signs in and creates material “Examination gloves” with unit “box”.
2. Owner creates supplier “Demo Medical Supplies”.
3. Authorized manager records price EGP 100.
4. Confirm no alert is generated on first observation.
5. Manager configures a 5% increase threshold.
6. Manager records EGP 110 for the same material and supplier.
7. Confirm one +10% alert is created for each eligible recipient.
8. Confirm alert shows EGP 100 → EGP 110, +EGP 10, +10%.
9. Mark alert as read and verify state persists.
10. Retry the same event and confirm no duplicate alert.
11. Sign in as a receptionist without material-price permission and confirm no access.

### Scenario C — Supplier independence
1. Record EGP 100 from Supplier A.
2. Record EGP 150 from Supplier B.
3. Confirm neither is incorrectly compared against the other.
4. Record EGP 110 from Supplier A.
5. Confirm comparison is against Supplier A's EGP 100 observation.

### Scenario D — Reminder round trip
1. Import tomorrow's appointments from a CSV of fictional data.
2. Run the reminder job; confirm one message per appointment.
3. Run it again; confirm no second message is created.
4. Replay the provider webhook for one message twice; confirm one event is stored.
5. Press confirm on one appointment and cancel on another.
6. Confirm the desk screen shows one confirmed and one cancelled, and the cancelled slot is free.
7. Send a free-text reply and confirm it appears in needs-attention.
8. Confirm the measurement figures reconcile with the message log.

### Scenario E — Approval chase
1. Create an insurer with a 24-hour promised turnaround.
2. Create an approval requested 30 hours ago.
3. Confirm it appears in the chase list above a newer one.
4. Run the chase job twice; confirm one task.
5. Close it as approved and confirm it leaves the chase list.

## 9. WhatsApp reminders

- [ ] **QA-56** Exactly one reminder exists per appointment per template version per day.
- [ ] **QA-57** Running the scheduled job twice sends one message, and the second run is logged as skipped.
- [ ] **QA-58** A retried provider delivery does not create a second message row.
- [ ] **QA-59** A retried provider webhook does not create a second message event.
- [ ] **QA-60** A confirm reply flips the appointment to confirmed, with a timestamp.
- [ ] **QA-61** A cancel reply frees the slot on the desk screen.
- [ ] **QA-62** A cancel reply cancels any scheduled reminder for that appointment.
- [ ] **QA-63** A reply for an unknown provider message id is stored as unmatched and changes no appointment.
- [ ] **QA-64** A free-text reply appears in needs-attention with the text stored.
- [ ] **QA-65** Times render in the clinic's timezone, and the stored value is UTC.
- [ ] **QA-66** The message preview shows the approved template wording with the variables filled.
- [ ] **QA-67** Arabic RTL renders correctly on the desk screen and in the message preview.
- [ ] **QA-68** A stop keyword blocks the next send for that patient.
- [ ] **QA-69** The webhook rejects an unsigned or mismatched request with 401 and stores nothing.

## 10. Insurance approvals

- [ ] **QA-70** An approval past its promised turnaround appears in the chase list.
- [ ] **QA-71** An approval inside its promised turnaround does not appear in the chase list.
- [ ] **QA-72** A closed approval (approved, rejected or abandoned) does not appear in the chase list.
- [ ] **QA-73** Hours waiting is computed from the requested time and is not stored.
- [ ] **QA-74** Chasing twice in one day creates one chase task, not two.
- [ ] **QA-75** Closing as rejected or abandoned without a reason is refused.
- [ ] **QA-76** The approval record has no field that accepts clinical text.

## 11. Demo data rules
- Use fictional clinic, staff, patient, supplier, and material records.
- Do not use real patient names, phone numbers, appointment details, invoices, or supplier documents.
- Clearly label demo price observations as sample data.
