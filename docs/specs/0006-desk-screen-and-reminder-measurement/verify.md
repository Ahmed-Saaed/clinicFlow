# Verify: Desk screen & reminder measurement · spec 0006 · updated 2027-01-01
_Steps derived from spec 0006 acceptance criteria and Value sourcing table. `/check verify` runs these; `/test` locks the durable ones._

## UI / manual
- [ ] Sign in as a clinic Owner or Desk user, visit `/en/desk` and `/ar/desk` -> verify Today and Tomorrow switcher, KPI strip, filter bar, daily appointment list, and needs attention panel render cleanly in both LTR and RTL with logical CSS and zero horizontal overflow -> AC-2, AC-8
- [ ] Keep `/en/desk` open while an inbound WhatsApp confirm or free text webhook updates the database -> confirm the appointment status and needs attention panel update within 5 seconds without a page reload, and verify `serverNowUtc` updates in Cairo time -> AC-1, AC-2
- [ ] Switch browser tabs away from `/en/desk` (`document.visibilityState === "hidden"`) -> verify polling pauses immediately and re fetches immediately upon returning to the tab -> AC-2
- [ ] Simulate 2 consecutive failed `GET /api/desk` responses -> verify a non blocking stale connection banner appears with a retry button while the existing list remains visible -> AC-2
- [ ] On a future appointment row on `/en/desk`, focus the disabled `No show` control via keyboard -> verify the tooltip explains future appointments cannot be marked no show, while `Seen` and `Cancel` (with confirmation dialog) work cleanly -> AC-4
- [ ] Open the logical end side Reminder Drawer (`Sheet`) from a Desk row -> verify filled Arabic or English template preview, delivery history, `failureCode` when failed, `serverNowUtc` anchored 1 hour cooldown countdown, and explicit error toast if manual resend returns HTTP `201` with `status: "FAILED"` -> AC-5
- [ ] Inspect an open free text reply in Needs Attention (including null sender or null reply text fallback), click `Resolve`, then toggle `Show resolved (7d)` -> verify open count drops immediately, resolved item shows resolver display name, and unmatched messages display the unmatched badge -> AC-3
- [ ] Visit `/en/measurement` and `/ar/measurement` from the sidebar -> switch presets (`Today`, `Last 7 days`, `Last 30 days`), verify the single day `Today` contextual note appears, filter by doctor, verify `Sent === Confirmed + Cancelled + No reply`, and verify `Export CSV` is visible to Owners and hidden from default Desk staff -> AC-6, AC-7, AC-8

## Commands
- [ ] `pnpm test` -> unit tests pass including `messages.test.ts` (AR/EN parity with `measurement` namespace) and `measurement.test.ts` (strict Cairo date validation and Excel CSV formula neutralization) -> AC-6, AC-7, AC-8
- [ ] `pnpm vitest run --config vitest.integration.config.ts src/server/services/__tests__/desk-measurement.integration.test.ts` -> all 5 PostgreSQL integration tests pass covering `GET /api/desk`, atomic/idempotent resolve plus `409` on never flagged events, `422` future `NO_SHOW`, unbounded reply Measurement reconciliation, foreign `doctorId` `404`, `DESK` `403` vs `OWNER` `200` CSV export with raw UTF-8 BOM (`0xEF 0xBB 0xBF`), CRLF, formula neutralization, and `message_log.exported` `AuditLog` -> AC-1, AC-3, AC-4, AC-6, AC-7
- [ ] `pnpm typecheck; pnpm lint; pnpm build` -> zero TypeScript, ESLint, or Next.js build errors -> AC-1, AC-2, AC-3, AC-4, AC-5, AC-6, AC-7, AC-8

## Acceptance-criteria coverage
- AC-1 covered by Desk live poll and integration test · AC-2 covered by Desk UI polling, visibility pause, and stale banner checks · AC-3 covered by Needs Attention UI check and resolve integration test · AC-4 covered by future `NO_SHOW` tooltip and `422` integration test · AC-5 covered by Reminder Drawer manual check · AC-6 covered by Measurement UI, unit, and integration tests · AC-7 covered by CSV export unit and integration tests · AC-8 covered by bilingual RTL/LTR UI checks and `messages.test.ts`
