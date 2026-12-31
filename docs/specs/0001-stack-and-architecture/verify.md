# Verify: Stack & architecture · spec 0001 · updated 2026-12-31
_Steps derived from spec 0001 and the scope Done when criteria. `/check verify` runs these; `/test` locks the durable ones._

## UI / manual
- [ ] Start the app locally (`pnpm dev` or `pnpm start`) and visit `/` → renders the ClinicFlow scaffold page with HTTP 200 and Tailwind styling applied → Done when (empty scaffold boots locally)
- [ ] Confirm `.env` is listed in `.gitignore` and `.env.example` contains placeholder values only, with no real credentials anywhere in the repo → Done when (keeps all secrets in environment variables)

## Commands
- [ ] `pnpm typecheck` → exits 0 with zero TypeScript errors → Done when (passes build)
- [ ] `pnpm build` (with no `.env` file present) → runs `prisma generate && next build` and exits 0 cleanly (confirms lazy environment validation) → Done when (passes build, secrets in env)
- [ ] Request `GET /api/health` while no PostgreSQL database is reachable → returns HTTP `503` with `{"status":"degraded","checks":{"app":"ok","db":"error"},"timestamp":"<ISO UTC>"}`, an `x-request-id` header, `cache-control: no-store`, and no raw database error or stack trace → Done when (exposes a health check)
- [ ] Start PostgreSQL (`docker compose up -d` or point `.env` `DATABASE_URL` and `DIRECT_URL` at a Neon branch), then request `GET /api/health` → returns HTTP `200` with `{"status":"ok","checks":{"app":"ok","db":"ok"},"timestamp":"<ISO UTC>"}` and an `x-request-id` header → Done when (exposes a health check)

## Acceptance-criteria coverage
- Stack decision recorded in spec → covered by `docs/specs/0001-stack-and-architecture/index.md`
- Empty scaffold boots locally → covered by UI / manual step 1
- Passes build → covered by Commands steps 1 and 2
- Exposes a health check → covered by Commands steps 3 and 4
- Keeps all secrets in environment variables → covered by UI / manual step 2 and Commands step 2
