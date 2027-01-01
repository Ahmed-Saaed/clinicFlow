# 0006. Desk screen and reminder measurement (Rationale)

## Context

ClinicFlow's Release 1 "Skateboard" already has the database schema (Spec `0002`), the bilingual Arabic RTL and English LTR UI foundation (Spec `0003`), authentication and strict tenant isolation (Spec `0004`), appointment management with CSV import (Feature 6), and the WhatsApp reminder plus inbound webhook loop (Spec `0005`). What is missing is the daily operational interface that makes Release 1 sellable to a real clinic in Egypt.

Two distinct staff roles depend on this feature. First, the clinic receptionist keeps the Desk screen open all day to track today's and tomorrow's appointments, watch patient confirmations, cancellations, and delivery failures arrive within seconds of WhatsApp webhooks, read unhandled patient free text replies verbatim, mark patients seen or no show (never allowing future no shows), and resend failed reminders within the 1 hour per appointment cooldown. Second, the clinic owner needs a Measurement screen that proves ClinicFlow is reducing no shows and paying for itself, where confirmed, cancelled, and no reply figures reconcile cleanly with sent reminders and where the clinic's message log can be exported to CSV for Microsoft Excel on Windows.

ClinicFlow runs on Next.js 16 on Vercel serverless (`fra1`) with PostgreSQL 17 on Neon (pooled via PgBouncer) and has no Redis, WebSocket server, or third party realtime broker. It also operates under Egyptian Law 151 of 2020 (Personal Data Protection Law), which means zero raw patient PII in logs, strict clinic tenant isolation, and auditable exports of patient contact logs.

## Options considered

### Option 1: Single visibility aware 5 second poll with read time measurement reconciliation and owner/auditor gated Excel safe CSV export

Use thin tenant scoped Route Handlers (`GET /api/desk`, embedding the first page of open needs attention items, plus `GET /api/desk/needs-attention` for pagination and resolved history) so each visible Desk tab runs a single poll every 5 seconds (pausing when hidden and refreshing immediately on focus or after local mutations). Compute Measurement totals at read time by partitioning every sent `Reminder` in the selected Cairo date range into exactly one outcome bucket (`confirmed`, `cancelled`, or `noReply`) from its latest linked inbound button `MessageEvent` via a Prisma relation filter, and return a count guarded (10,000 row max) UTF-8 BOM CRLF CSV with formula injection neutralization gated to `OWNER`, `OPERATOR`, or staff granted `audit.read`.

**Pros**:
- Zero new infrastructure, secrets, or vendors (works natively on Vercel serverless and Neon PgBouncer).
- Meets the 5 second live update requirement cleanly while pausing background tabs to keep Vercel invocations and DB load minimal.
- Read time cohort partitioning guarantees `sent === confirmed + cancelled + noReply` by construction, with zero risk of stale cached counters.
- Reuses existing Feature 6 appointment status mutations and Spec `0005` reminder preview/resend endpoints with zero Prisma migrations.

**Cons**:
- Steady 5 second polling produces periodic requests while a Desk tab is open and active, even during quiet periods.
- Synchronous CSV export must enforce a row cap (10,000 rows) to stay well inside Vercel memory and execution limits.

### Option 2: Server Sent Events (SSE) push stream from Next.js Route Handlers

Open a persistent SSE connection from the Desk screen to `/api/desk/stream` and push appointment and reply updates as webhooks arrive.

**Pros**:
- Sub second update delivery when a webhook arrives, with fewer idle HTTP requests when nothing changes.

**Cons**:
- Vercel serverless functions are poorly suited to long lived open connections and bill by active duration.
- Serverless instances do not share memory, so pushing from `/api/webhooks/whatsapp` to an open SSE stream requires adding a pub/sub broker (such as Upstash Redis), because Postgres `LISTEN/NOTIFY` is unsupported across Neon PgBouncer transaction pooling.
- Adds significant operational complexity and reconnection edge cases for 1 to 3 concurrent receptionists per clinic.

### Option 3: Managed realtime service (Pusher or Ably) plus materialized measurement rollups

Publish webhook updates to a managed WebSocket channel per clinic and maintain daily summary tables updated on every webhook and reminder send.

**Pros**:
- Instant push updates across many concurrent tabs and constant time reads for multi year analytics.

**Cons**:
- Introduces a paid third party vendor, channel authentication endpoint, new secrets, and another failure mode on the critical webhook path.
- Stored rollup tables easily drift from `MessageEvent` logs when retries, late status webhooks, or manual edits happen, risking broken reconciliation on the owner's Measurement screen.

## Rationale

Option 1 fits ClinicFlow's constraints and Release 1 Skateboard goal best (basis: `AGENTS.md`, Spec `0001` stack, and Spec `0005` webhook architecture). A small private clinic typically keeps 1 to 3 Desk tabs open during clinic hours. Visibility aware 5 second polling satisfies the 5 second live status and needs attention SLA without adding Redis, a managed WebSocket vendor, or persistent serverless connections, and it recovers automatically from brief Egyptian clinic Wi-Fi drops.

For Reminder Measurement, deriving counts at read time from `Reminder` rows (`status IN ('SENT', 'DELIVERED', 'READ')` with `sentAt` in the Cairo date range) and classifying each sent reminder by its latest linked `BUTTON_CONFIRM` or `BUTTON_CANCEL` `MessageEvent` prevents drift and guarantees the exact mathematical reconciliation (`sent === confirmed + cancelled + noReply`) that clinic owners expect when cross checking the message log (basis: `PRD.md` Section 8.2 and "never store derived values" feature design rule). Prepending a UTF-8 BOM and neutralizing spreadsheet formula prefixes (`=`, `+`, `-`, `@`, tab, carriage return) ensures exported Arabic CSV logs open safely and legibly in Microsoft Excel on Windows without formula injection risk (basis: OWASP CSV injection guidance and Egyptian Law 151 of 2020 auditability).

## References

**Project sources**:
- `AGENTS.md` and `src/components/AGENTS.md`: Clean Architecture boundaries, `getTenantDb(ctx)`, Cairo time, logical CSS, and bidi isolation rules.
- `PRD.md` (Section 8) and `docs/scope/scope.md` (Feature 8): 5 second Desk refresh, verbatim needs attention, 1 hour manual resend cap, future no show refusal, measurement reconciliation, and CSV message log export.
- `docs/specs/0002-core-data-model/index.md`: Existing `Appointment`, `Reminder`, `MessageEvent`, and `AuditLog` tables and indexes.
- `docs/specs/0003-design-system-and-ui-foundation/index.md`: Clinical Calm Teal tokens, `ClinicShell`, `Sheet`, `CairoTime`, `BidiIsolate`, and `StatusBadge`.
- `docs/specs/0004-authentication-and-clinic-workspace/index.md`: Canonical permission matrix (`appointments.read`, `appointments.write`, `appointments.reminders.read`, `appointments.reminders.send`) and `withApiAuth`.
- `docs/specs/0005-whatsapp-reminders-and-webhook-loop/index.md`: Existing reminder list, preview, and 1 hour rate limited resend endpoints plus `MessageEvent.needsAttention` writes.

**Practices & standards**:
- Visibility aware short polling for low concurrency serverless dashboards.
- Read time cohort partitioning to guarantee financial and operational count reconciliation.
- RFC 4180 CSV encoding with UTF-8 BOM for Arabic Excel compatibility and OWASP CSV formula injection neutralization.
- Egyptian Law 151 of 2020 (Personal Data Protection Law) audit logging for patient contact exports.
