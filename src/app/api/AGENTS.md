# API Route Handlers (`src/app/api/`)

## Overview

Thin Next.js 16 App Router HTTP boundaries for ClinicFlow. Route Handlers parse query or JSON inputs, enforce authentication and permissions, delegate to `src/server/services/`, and serialize consistent JSON or CSV responses with `x-request-id`.

## Key files

| File | Owns |
|---|---|
| `src/app/api/health/route.ts` | Public liveness and database readiness probe (`Cache-Control: no-store`) |
| `src/app/api/auth/[...all]/route.ts` | Lazy Better Auth handler plus demo password change guard (`403 DEMO_ACTION_RESTRICTED`) |
| `src/app/api/inngest/route.ts` | Inngest `serve()` endpoint registering all 6 scheduled and worker functions (`GET`, `POST`, `PUT`) |
| `src/app/api/webhooks/whatsapp/route.ts` | Meta webhook verification (`GET`) and raw byte HMAC SHA256 signed event ingestion (`POST`) |
| `src/app/api/demo/*/route.ts` | Public `enter` (same origin + Postgres IP rate limit) and authenticated `switch-role` / `reset` sandbox routes |
| `src/app/api/desk/**`, `measurement/**`, `appointments/**`, `materials/**`, `suppliers/**`, `notifications/**`, `insurers/**`, `approval-requests/**`, `patients/**`, `workspace/**` | Authenticated clinic scoped operational APIs wrapped with `withApiAuth` |

## Conventions

- **Always dynamic**: Export `export const dynamic = "force-dynamic";` on every Route Handler so Next.js never statically caches live clinic data.
- **Standard auth wrapper**: Wrap authenticated routes with `withApiAuth({ permission | permissions | roles }, handler)` from `src/server/auth/session.ts`. It attaches `x-request-id`, resolves `AuthContext` from PostgreSQL, awaits Next 16 async `params`, and maps `AppError` / `ZodError` to `{ error: { code, message, requestId } }` (plus `Retry-After` on `RateLimitError`).
- **No store on sensitive reads**: Attach `cache-control: no-store` on health, Desk, Needs Attention, Measurement, and CSV export responses. CSV exports also set `x-content-type-options: nosniff`, UTF 8 BOM (`\uFEFF`), and CRLF line endings.
- **Proxy bypass**: `src/proxy.ts` intentionally bypasses `/api/*` so `next-intl` locale prefixes never intercept API routes.

## Gotchas

- **Webhook raw body**: `POST /api/webhooks/whatsapp` must read raw bytes via `request.arrayBuffer()` (with a 1 MB size cap) and verify `X-Hub-Signature-256` with `crypto.timingSafeEqual` before parsing JSON.
- **Next 16 async params**: Dynamic route `params` is a `Promise` in Next.js 16; `withApiAuth` awaits it for you before passing `params` into the handler.
- **Register new Inngest jobs**: Any new function added under `src/server/inngest/functions/` must be added to the `functions` array in `src/app/api/inngest/route.ts`.

_Drafted by /audit from the repo, worth a quick human pass. Edit freely: once a line stops matching this draft, later runs treat it as curated and will flag rather than overwrite it._
