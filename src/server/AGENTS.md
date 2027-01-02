# Server Domain & Infrastructure (`src/server/`)

## Overview

Holds ClinicFlow's backend domain services, Better Auth session and permission layer, tenant scoped Prisma wrapper, Inngest background jobs, WhatsApp Cloud API adapters, and shared server utilities. All business rules, transactions, and external integrations live here so `src/app/` stays thin.

## Key files

| File | Owns |
|---|---|
| `src/server/db/tenant.ts` | `getTenantDb(ctx)` strict tenant wrapper (18 clinic models, append only guards, strips raw SQL and global models) |
| `src/server/db/prisma.ts` | `getSystemDb()` raw Prisma client singleton for auth, webhooks, seeds, cron scans, and row locked SQL |
| `src/server/auth/auth.ts` | Lazy `getAuth()` Better Auth setup (`cookieCache: false`, DB rate limits, `disableSignUp: true`, audit hooks) |
| `src/server/auth/permissions.ts` | 21 canonical dot notation permissions, role defaults (`OWNER`, `OPERATOR`, `DESK`), and grantable desk permissions |
| `src/server/auth/session.ts` | `getOptionalAuthContext`, `requireAuth`, `requirePermission`, `requireRole`, and `withApiAuth` route wrapper |
| `src/server/services/*.service.ts` | Domain services (`appointment`, `approval`, `demo`, `desk`, `insurer`, `material`, `measurement`, `notification`, `price-alert-rule`, `price-observation`, `reminder`, `stock-ledger`, `supplier`, `whatsapp-webhook`, `workspace`) |
| `src/server/inngest/client.ts` | Inngest client (`id: "clinicflow"`) and `assertInngestConfigured()` |
| `src/server/inngest/functions/*.ts` | Scheduled Cairo crons and workers (`reminders`, `demo-reset`, `stock-jobs`, `approval-jobs`) |
| `src/server/integrations/whatsapp/` | `WhatsAppProvider` interface, Meta Graph API adapter, and deterministic `MockWhatsAppProvider` |
| `src/server/lib/env.ts` | Lazy Zod environment getters so `next build` passes without live runtime secrets |
| `src/server/lib/errors.ts` | `AppError` hierarchy (`ValidationError` 422, `ConflictError` 409, `RateLimitError` 429, `DemoActionRestrictedError` 403, etc.) |
| `src/server/lib/time.ts` | `Africa/Cairo` DST aware day bounds, Arabic Indic date/time parsers, and `@db.Date` UTC midnight helpers |
| `src/server/lib/logger.ts` | Pino structured logger with PII, secret, and supplier quote redaction |

## Conventions

- **Zod at service boundaries**: Export Zod 4 input and query schemas alongside inferred types from each service. Use `z.coerce.number()` and empty string preprocessors for query params, and forbid direct `onHandQuantity` mutation with `z.never()`.
- **Tenant isolation first**: Default to `getTenantDb(ctx)` for clinic scoped operations. When a service needs `$queryRaw` (such as `SELECT ... FOR UPDATE` in `stock-ledger.service.ts`) or joins global tables (`Clinic`, `User`, `Account`, `Session`) in the same transaction, use `getSystemDb()` and explicitly filter every clinic query by `clinicId`.
- **Zero PII in logs and AuditLog**: Store only IDs, counts, statuses, date ranges, and booleans in `AuditLog.metadata` and Pino logs. Never log patient names, phone numbers, free text replies, supplier quotes, or passwords.
- **Opaque background payloads**: Inngest events carry only opaque UUIDs (`clinicId`, `reminderId`, `appointmentId`), never patient PII. Convert permanent WhatsApp provider errors to `NonRetriableError` immediately while allowing transient errors to retry.
- **Demo sandbox guardrails**: `getWhatsAppProvider({ isDemo: true })` unconditionally forces `MockWhatsAppProvider`, overriding env and test overrides. Scheduled crons and inbound webhooks skip `isDemo: true` clinics, and `demo.service.ts` verifies `isDemo === true` before resetting fixture data.

## Gotchas

- **Lazy singletons**: Keep `getAuth()` and `src/server/lib/env.ts` getters lazy so `next build` succeeds without live production secrets. Reset caches in tests via `resetAuthCache()` and `resetServerEnvCache()`.
- **Append only tables**: `getTenantDb(ctx)` throws `TenantContextError` on updates/deletes to `AuditLog`, `PatientConsent`, `StockMovement`, and `MaterialPriceObservation`, and restricts `MessageEvent` updates strictly to `{ needsAttention, attentionResolvedAt, attentionResolvedByUserId }`.
- **Session revocation**: `cookieCache` is intentionally disabled in Better Auth so disabling a user or deactivating a clinic membership takes effect immediately on the next request.
- **Partial unique indexes**: Automated reminders enforce uniqueness on `(clinic_id, appointment_id, template_name, template_version, send_date)` when `isManualResend = false`, and open low stock alerts enforce uniqueness via `notifications_open_low_stock_key` (`createMany({ skipDuplicates: true })`).

## Related specs

- [0002 Core data model](../../docs/specs/0002-core-data-model/index.md)
- [0004 Authentication and clinic workspace](../../docs/specs/0004-authentication-and-clinic-workspace/index.md)
- [0005 WhatsApp reminders and webhook loop](../../docs/specs/0005-whatsapp-reminders-and-webhook-loop/index.md)
- [0006 Desk screen and reminder measurement](../../docs/specs/0006-desk-screen-and-reminder-measurement/index.md)
- [0007 Public landing page and interactive sandbox demo](../../docs/specs/0007-public-landing-page-and-interactive-sandbox-demo/index.md)
- [0008 Materials, suppliers and stock ledger](../../docs/specs/0008-materials-suppliers-and-stock-ledger/index.md)

_Drafted by /audit from the repo, worth a quick human pass. Edit freely: once a line stops matching this draft, later runs treat it as curated and will flag rather than overwrite it._
