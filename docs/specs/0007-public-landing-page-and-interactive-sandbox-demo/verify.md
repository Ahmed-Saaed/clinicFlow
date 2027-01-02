# Verify: public landing page & interactive sandbox demo · spec 0007 · updated 2027-01-02
_Steps derived from spec 0007 acceptance criteria and value sourcing table. `/check verify` runs these; `/test` locks the durable ones._

## UI / manual
- [x] Visit `/ar`, `/en`, `/ar/privacy`, `/en/privacy`, `/ar/terms`, and `/en/terms` on desktop (`1280px`) and mobile (`375px`) -> expect HTTP 200, matching `lang` and `dir` (`rtl` for `/ar`, `ltr` for `/en`), zero horizontal overflow, working mobile slide over drawer, and all six landing sections in order (Hero with live Desk preview card, Value Pillars with Live and Roadmap badges, How It Works, Trust and Law 151 guarantee, Interactive Sandbox callout, Footer) -> AC-1, AC-3
- [x] Inspect `<head>` on `/ar`, `/en`, `/ar/privacy`, `/en/privacy`, `/ar/terms`, and `/en/terms` -> expect localized `<title>`, `<meta name="description">`, `rel="canonical"`, `hreflang` alternates (`ar`, `en`, `x-default`), Open Graph (`ar_EG` or `en_US`), Twitter large image tags, and `SoftwareApplication` JSON LD on `/ar` and `/en` (and `noindex, nofollow` on `/en/sign-in` and `/en/desk`) -> AC-2
- [x] Set `NEXT_PUBLIC_CONTACT_EMAIL` and `NEXT_PUBLIC_APP_URL` and visit `/ar/privacy` and `/en/terms` -> expect the configured contact email wrapped in bidi isolation and canonical URLs anchored to the configured public site URL -> AC-2, AC-3
- [x] Click Try Live Demo (Owner) on `/en` -> expect `POST /api/demo/enter` to set an `httpOnly` Better Auth session cookie, land on `/en/desk` with today and tomorrow fictional `(Demo)` / `(تجريبي)` appointments and two open Needs Attention replies, and show the persistent Demo Sandbox Banner -> AC-4, AC-5, AC-6
- [x] Inside the demo clinic, navigate to `/en/settings`, then click Reception Desk in the Demo Sandbox Banner -> expect clean redirect off `/en/settings` to `/en/desk`, Desk role active in the banner, and Settings link hidden from navigation -> AC-5
- [x] Click Switch to Owner in the Demo Sandbox Banner -> expect Owner role active and Settings navigation restored -> AC-5
- [x] Click Reset Demo once -> expect success toast and clean baseline data; click Reset Demo again within 5 minutes -> expect rate limit toast (`429`) -> AC-5, AC-6
- [x] Click Exit Demo in the Demo Sandbox Banner -> expect sign out and return to `/en` -> AC-5
- [x] Set `DEMO_SANDBOX_ENABLED=false` -> expect landing page to hide Try Live Demo CTAs and show concierge contact CTA, and `POST /api/demo/enter` to return `404` -> AC-4, AC-8

## Commands
- [x] `curl -i -s http://localhost:3000/robots.txt` and `curl -i -s http://localhost:3000/sitemap.xml` -> expect HTTP 200 without locale redirect, `/api/`, `/sign-in`, `/design-system`, and workspace routes disallowed in `robots.txt`, and only public bilingual routes in `sitemap.xml` -> AC-2
- [x] `pnpm test` -> expect `src/i18n/__tests__/messages.test.ts` (full `ar.json`/`en.json` parity) and `src/server/services/__tests__/demo.test.ts` (env defaults, `DESK` off `/settings` redirect, mock WhatsApp override in `meta` mode, sitemap/robots) to pass -> AC-2, AC-3, AC-5, AC-7
- [x] `pnpm vitest run --config vitest.integration.config.ts src/server/services/__tests__/demo.integration.test.ts` -> expect stale Cairo date auto reset, `POST /api/demo/enter` same origin `403` and 15/60s `429` with `Retry-After`, real clinic `403` refusal on `/api/demo/switch-role` and `/api/demo/reset`, 5 minute global reset cooldown, demo write guardrails (`403 DEMO_ACTION_RESTRICTED`, CSV 50 row cap `422`), and mock only manual reminder resend even with `WHATSAPP_PROVIDER_MODE=meta` to pass -> AC-4, AC-5, AC-6, AC-7, AC-8
- [x] `pnpm playwright test e2e/public-demo.spec.ts` -> expect RTL/LTR public pages, `/robots.txt`, `/sitemap.xml`, one click demo launch, Owner to Desk switch off `/settings`, and Exit Demo to pass -> AC-1, AC-2, AC-3, AC-4, AC-5, AC-8

## Acceptance-criteria coverage
- AC-1: covered by UI step 1 and Playwright E2E
- AC-2: covered by UI steps 2 and 3, `robots.txt`/`sitemap.xml` check, `demo.test.ts`, and Playwright E2E
- AC-3: covered by UI steps 1 and 3 and `messages.test.ts`
- AC-4: covered by UI steps 4 and 9, `demo.integration.test.ts`, and Playwright E2E
- AC-5: covered by UI steps 4, 5, 6, 7, and 8, `demo.test.ts`, `demo.integration.test.ts`, and Playwright E2E
- AC-6: covered by UI steps 4 and 7 and `demo.integration.test.ts`
- AC-7: covered by `demo.test.ts` and `demo.integration.test.ts`
- AC-8: covered by `demo.integration.test.ts` and `e2e/public-demo.spec.ts`
