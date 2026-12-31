# Implementation Plan — ClinicFlow

## Delivery rule
Do not build the whole product before validating the problem. Start with clinic interviews and a clickable prototype. Build the smallest sellable workflow after evidence from real clinic staff.

## Phase 0 — Discovery (before backend)
1. Interview 10 small private clinics across several specialties.
2. Ask how enquiries, appointments, no-shows, follow-ups, and supplier price changes are currently tracked.
3. Ask who records supplier quotes, how price changes are noticed, and what decisions are made when prices rise.
4. Ask what happens when a receptionist or manager is absent.
5. Ask what they currently pay for, what they tried, and what they stopped using.
6. Do not pitch the solution until the current workflow is understood.
7. Record anonymized patterns; do not collect patient data.

**Gate:** At least 5 clinics independently describe a recurring workflow problem. Treat material-price tracking as a separate hypothesis until multiple clinics confirm it matters.

Discovery is already partly done. The conversations behind this kit named no-shows, material prices and stock, and insurance delays as the recurring pain, which is why those four features are the scope in `PRD`. Keep the gate for anything added beyond them.

## Phase 1 — Prototype
Build a clickable prototype with fictional data, in this order:
- Appointment creation and status update
- Reminder preview: the approved template with the variables filled
- Desk screen: today and tomorrow, confirmations, needs-attention
- Materials list
- Add supplier price observation
- Price history view
- Stock threshold and low-stock alert
- Insurance approval list and chase list
- Optional: dashboard / Today's Action Queue, patient/enquiry creation, patient pipeline, follow-up task, price alert inbox

Test with at least 3 receptionists or clinic owners. Observe whether they can complete the workflows without coaching.

**Gate:** Users understand the core workflow and at least one clinic is willing to pay for a pilot.

## Phase 2 — Sellable core

Implement in this order. Deliver each as a vertical slice: schema → API/service → UI → tests.

1. Project foundation, environment configuration, database migrations.
2. Authentication and clinic membership.
3. Tenant isolation and role-based permissions.
4. Appointment management.
5. WhatsApp reminders: approved templates, the reminder row, idempotent sending.
6. Inbound webhook, message events, confirm and cancel.
7. The desk screen: today and tomorrow, needs-attention, manual resend, no-show.
8. Materials and suppliers, stock movements and thresholds.
9. Append-only price observations and price history.
10. Insurance insurers and approval requests, the chase list and the daily summary.
11. Arabic and English localization and RTL.
12. Audit logging.

Dormant recall comes after the core, because it needs a clean visit history and a recorded marketing consent before it can send anything.

## Phase 3 — First deployment
- Create a clinic workspace.
- Configure roles and permissions.
- Use fictional data for training.
- Only import real data after appropriate authorization and privacy/legal review.
- Train staff using their real workflow, not a feature tour.
- Observe usage and fix blockers.
- Review whether material-price alerts are actually acted upon.
- Ask for payment and renewal; do not treat compliments as validation.

## Suggested order of implementation
| Priority | Slice | Why |
|---|---|---|
| P0 | Auth, clinic membership, tenant isolation | Foundation and security |
| P0 | Appointments and reminders | First value, first measurable number |
| P0 | Inbound webhook and message events | Closes the loop and proves idempotency |
| P0 | Desk screen: confirmations, needs-attention, no-show | Where the answers are actually used |
| P1 | Materials, suppliers, stock movements and thresholds | Clinics asked for it; cash impact |
| P1 | Price observations and history | Creates a trustworthy cost record |
| P1 | Insurance approvals and chase list | Cash-flow pain, no clinical data |
| P1 | Arabic RTL and responsive usability | Required for the target market |
| P2 | Dormant recall | Needs consent and a clean visit history |
| P2 | Reports and exports | After the core is used |
| P3 | Enquiry and interaction pipeline (optional) | No clinic asked for it |
| P3 | Email and WhatsApp enquiry intake (optional) | Only after demand is proven |

## Optional — enquiry and interaction pipeline
The original plan put patient enquiries and interaction history in the sellable core. It is optional now, for one reason: no clinic asked for it. The conversations that produced this kit were about no-shows, material prices and stock, and insurance delays. Enquiry tracking is a real problem for clinics that advertise, but it competes for the same weeks as the features someone has already described as painful, so it waits until a paying clinic asks for it. If it is built later it reuses `Patient`, `FollowUpTask` and `AuditLog`, and adds `Enquiry` and `PatientInteraction` without touching the reminder path.

## Material price notification acceptance flow
1. Owner creates a material and supplier.
2. Authorized manager records first price observation: EGP 100 per box.
3. No price-change alert is created because there is no prior observation.
4. Manager records second observation for same material/supplier/currency: EGP 110.
5. With a 5% increase threshold, system calculates +10% and creates one in-app alert for each eligible recipient.
6. Re-submitting the same request or retrying the job does not create duplicate alerts.
7. Recipient opens alert and sees old/new prices, absolute and percentage changes, supplier, date, and link to history.
8. Unauthorized receptionist cannot read or create material price observations unless granted permission.

## Delivery discipline
- Keep a working main branch.
- Use feature branches or small commits.
- Add migrations and tests with each schema/logic change.
- Avoid placeholder buttons and fake integrations.
- No external supplier data integrations in MVP.
- Do not add AI features unless a validated workflow specifically needs them.
- Do not expand into inventory or purchasing without customer evidence.
