# 0003. Design system and bilingual UI foundation

**Date**: 2026-12-31
**Status**: In Progress

## Summary

ClinicFlow will ship a bilingual Arabic (right to left) and English (left to right) interface foundation built on Tailwind CSS 4, `shadcn/ui` with Radix UI primitives, `next-intl`, and `lucide-react`. A new root `design.md` defines the Clinical Calm Teal visual language, logical CSS rules, and typography (`IBM Plex Sans Arabic` paired with `IBM Plex Sans`), while shared formatters handle `Africa/Cairo` 12 hour times, smart decimal EGP amounts, and bidirectional text isolation for phone numbers and figures. This gives Release 1 screens a cohesive, accessible component kit and workspace shell so RTL never has to be retrofitted later.

## Requirements

**User stories**:
- As a clinic receptionist working in Arabic all day, I want a calm, high contrast right to left layout where patient phone numbers, appointment times, and EGP amounts stay readable inside Arabic sentences so that I never misread a booking.
- As a clinic owner who switches between Arabic and English, I want one click language switching that keeps my current screen and formats times in `Africa/Cairo` and money in EGP cleanly in both directions.
- As a developer building Release 1 through Release 4 screens, I want `design.md`, `next-intl` routing, accessible `shadcn/ui` components, and a reusable workspace shell ready upfront so every page looks cohesive without rebuilding primitives.

**Acceptance criteria**:
- **AC-1**: A root `design.md` file documents the Clinical Calm Teal visual system (complete light mode semantic color tokens including solid `--destructive`, `--ring`, `--accent`, and `--sidebar-*` with dark mode hooks reserved, `IBM Plex Sans Arabic` and `IBM Plex Sans` typography scale with Arabic safe line heights, spacing ladder, border radius, logical CSS rules banning physical `left` and `right` layout classes with explicit `tw-animate-css` slide animation and `dir="ltr"` tel/email input rules, directional icon mirroring rules, and bidi isolation conventions).
- **AC-2**: `next-intl` locale routing serves `/ar/...` (default locale, `dir="rtl"`, `lang="ar"`) and `/en/...` (`dir="ltr"`, `lang="en"`), redirects `/` to the `NEXT_LOCALE` cookie or `/ar`, resolves unknown paths (including unprefixed `/fr` redirected to `/ar/fr`) to a localized 404 page inside `[locale]/layout.tsx`, and strictly bypasses `/api/*`, `/_next/*`, and static asset paths in `src/proxy.ts` so `/api/health` and future webhooks are never redirected.
- **AC-3**: Missing translation keys never fall back silently to the other language in either Server Components or Client Components; `src/i18n/request.ts` (with `timeZone: "Africa/Cairo"`) and a thin client `IntlProvider` wrapper both log missing keys without PII and render `[MISSING: <namespace>.<key>]` (or `[MISSING: <key>]` when unnamespaced), and `messages/ar.json` plus `messages/en.json` ship matching starter namespaces (`common`, `nav`, `states`, `validation`, `designSystem`).
- **AC-4**: Pure browser safe formatting modules (`src/lib/format/time.ts`, `src/lib/format/money.ts`, `src/lib/format/phone.ts`) convert UTC timestamps to `Africa/Cairo` 12 hour strings (`ص`/`م` in Arabic, `am`/`pm` in English, Western digits `0` to `9`, normalized ASCII spaces), format integer EGP minor units (`unitPriceMinor`) with comma thousands grouping, prefix minus sign, and smart decimals (`1,250 ج.م` / `EGP 1,250`, `-120.50 ج.م` / `-EGP 120.50`), format Egyptian E.164 phone numbers cleanly (`+20 100 123 4567`), and isolate bidi tokens so digits never flip and Arabic suffixes (`م`, `ج.م`) stay in natural RTL reading order.
- **AC-5**: `shadcn/ui` (initialized with `--base radix`, Tailwind CSS 4 semantic tokens in `src/app/globals.css`, wrapped in Radix `DirectionProvider` from the exact same `radix-ui` package as the primitives) provides the Release 1 starter primitives (`Button`, `Input`, `Label`, `Textarea`, `Select`, `Field`, `Badge`, `Card`, `Table`, `Dialog`, `Sheet` with `side="start"`, `DropdownMenu`, `Skeleton`, `Alert`, `Empty`, `Separator`, `Spinner`, `Sonner` with hardcoded `theme="light"` and RTL aware position) alongside `lucide-react`, `react-hook-form`, and `@hookform/resolvers` (`>= 5.1.0` for Zod 4), with logical CSS only and visible keyboard focus states.
- **AC-6**: ClinicFlow composite primitives (`BidiIsolate`, `CairoTime`, `EgpAmount`, `StatusBadge`, `DirectionalIcon`, `EmptyState`, `ErrorState`, `LoadingState`, `LocaleSwitcher` wrapped in `<Suspense>`) work in both RTL and LTR, mirror directional icons (arrows, chevrons) in RTL by default without mirroring non directional icons (logos, checkmarks, phone icons), and preserve the active route and query parameters when switching locales.
- **AC-7**: A responsive `ClinicShell` layout renders a logical `start` sidebar (`w-64`) on desktop (`lg` and above), a slide over `Sheet` drawer (`side="start"`, closing on navigation) on smaller viewports, and a sticky top bar with slots for clinic name, `LocaleSwitcher`, and optional user menu, usable immediately by Release 1 screens without requiring authentication in Feature 4.
- **AC-8**: A development only `/[locale]/design-system` showcase route renders color tokens, typography scale, bidi isolation examples (Egyptian phone numbers, Cairo times, EGP amounts inside Arabic sentences), starter components, form validation feedback, toast triggers, and `ClinicShell` in both `/ar/design-system` and `/en/design-system`, and returns `notFound()` when `NODE_ENV === "production"` (verified in unit tests).

## Decision

**Chosen option**: Option 1: Full Release 1 UI foundation with `design.md`, `next-intl` prefixed routing, Radix `shadcn/ui` starter kit, bidi formatters, and `ClinicShell`.

Establish `design.md` as the visual source of truth and build the complete bilingual RTL and LTR foundation (`next-intl`, Clinical Calm Teal Tailwind CSS 4 tokens, `IBM Plex Sans Arabic` + `IBM Plex Sans`, Radix `shadcn/ui` starter kit, `react-hook-form` + Zod 4, `sonner`, Cairo/EGP/bidi primitives, `ClinicShell`, and a development only preview page) in Feature 4 before any Release 1 feature screens begin.

**Implementation skills**: `shadcn` (`shadcn-ui/ui`, `.agents/skills/shadcn/`) · `next-intl-app-router` (`liuchiawei/agent-skills`, `.agents/skills/next-intl-app-router/`) · `ask-sonner` (`emilkowalski/skills`, `.agents/skills/ask-sonner/`) · `react-hook-form` (`pproenca/dot-skills`, `.agents/skills/react-hook-form/`) · `vercel-react-best-practices` (`vercel-labs/agent-skills`, `.agents/skills/vercel-react-best-practices/`) · `vercel-composition-patterns` (`vercel-labs/agent-skills`, `.agents/skills/vercel-composition-patterns/`) · `web-design-guidelines` (`vercel-labs/agent-skills`, `.agents/skills/web-design-guidelines/`)

## Feature design

**Data model sketch**:
No database tables or Prisma schema changes are required in Feature 4. Clinic locale (`Clinic.locale`, values `ar` and `en`), clinic timezone (`Africa/Cairo`), and currency (`Clinic.defaultCurrency`, `EGP`, stored in integer minor units) were established in Spec 0002.

**Visual tokens and typography (`design.md` + `src/app/globals.css`)**:
- **Palette (Clinical Calm Teal, light mode only for Release 1, CSS variables structured for future `.dark` tokens)**:
  - Canvas background (`--background`): `#F8FAFC` (soft slate), foreground (`--foreground`): `#0F172A`
  - Card and elevated surface (`--card`): `#FFFFFF`, `--card-foreground`: `#0F172A`, subtle border (`--border`, `--input`): `#E2E8F0`
  - Primary brand action (`--primary`): `#0F766E` (deep clinical teal), hover `#115E59`, `--primary-foreground`: `#FFFFFF`
  - Secondary neutral surface (`--secondary`): `#F1F5F9`, `--secondary-foreground`: `#0F172A`
  - Interactive accent hover (`--accent`): `#F0FDFA`, `--accent-foreground`: `#0F766E`
  - Solid destructive action (`--destructive`): `#DC2626`, `--destructive-foreground`: `#FFFFFF` (for destructive buttons and invalid borders; separate from pastel badge/alert surfaces)
  - Focus ring (`--ring`): `#0F766E` (2px visible outline with offset for keyboard navigation)
  - Muted ink (`--muted-foreground`): `#475569` (WCAG AA contrast >= 4.5:1 on white and `#F8FAFC`), `--muted`: `#F1F5F9`
  - Sidebar tokens (`--sidebar`, `--sidebar-foreground`, `--sidebar-accent`, `--sidebar-border`): `#FFFFFF`, `#0F172A`, `#F0FDFA`, `#E2E8F0`
  - Semantic status tokens (soft background / high contrast foreground / border for `StatusBadge` and `Alert`):
    - `success` (`CONFIRMED`, `DELIVERED`, `READ`): emerald (`#ECFDF5` / `#065F46` / `#A7F3D0`)
    - `warning` (`SCHEDULED`, `SENT`, `PENDING`): amber (`#FFFBEB` / `#92400E` / `#FDE68A`)
    - `destructive` (`FAILED`, `CANCELLED`, `NO_SHOW`): rose/red (`#FEF2F2` / `#991B1B` / `#FECACA`)
    - `info` (`BOOKED`): teal (`#F0FDFA` / `#115E59` / `#99F6E4`)
    - `neutral` (`SEEN`, `SKIPPED`): slate (`#F1F5F9` / `#334155` / `#CBD5E1`)
- **Typography (`next/font/google`)**:
  - Arabic primary font: `IBM_Plex_Sans_Arabic` (weights `400`, `500`, `600`, `700`, variable `--font-ibm-plex-arabic`)
  - Latin primary font: `IBM_Plex_Sans` (weights `400`, `500`, `600`, `700`, variable `--font-ibm-plex-latin`)
  - Attach both `.variable` classes directly to `<html>` (alongside `lang={locale}` and `dir={dir}`) so Radix Portals (`Dialog`, `Sheet`, `Select`, `DropdownMenu`, `Toaster`) inherit fonts and `rtl:` styles.
  - In Tailwind CSS 4 `@theme inline`, bind `--font-sans: var(--font-active-sans);` where `html[lang="ar"]` sets `--font-active-sans: var(--font-ibm-plex-arabic), var(--font-ibm-plex-latin), sans-serif;` and `html[lang="en"]` sets `--font-active-sans: var(--font-ibm-plex-latin), var(--font-ibm-plex-arabic), sans-serif;` (avoiding Tailwind v4 inlining a fixed single locale stack).
  - Type scale (with Arabic friendly line heights so ascenders and diacritics never clip): Page title `24px`/`1.5rem` (`font-semibold`, line height `1.35`), Section heading `18px`/`1.125rem` (`font-semibold`, line height `1.4`), Card title `16px`/`1rem` (`font-semibold`, line height `1.45`), Body `14px`/`0.875rem` (`font-normal`, line height `1.6`), Label/caption `12px`/`0.75rem` (`font-medium`, line height `1.5`).
  - Tabular numerals (`tabular-nums`) applied on all times, counts, phone numbers, and EGP amounts.
- **Spacing, radius, and logical CSS**:
  - Spacing scale follows 4px increments (`4`, `8`, `12`, `16`, `24`, `32px`), default radius `0.5rem` (`rounded-lg` on cards/dialogs, `rounded-md` on inputs/buttons).
  - Logical Tailwind utilities only (`ms-*`, `me-*`, `ps-*`, `pe-*`, `start-*`, `end-*`, `text-start`, `text-end`, `border-s`, `border-e`, `rounded-s-*`, `rounded-e-*`, `flex gap-*` instead of `space-x-*`/`space-y-*`).
  - Two narrow documented exceptions in `design.md`: (1) `tw-animate-css` slide animations on `SheetContent` use `ltr:data-[state=open]:slide-in-from-left rtl:data-[state=open]:slide-in-from-right` because no logical slide keyframes exist; (2) `<Input type="tel">` and `<Input type="email">` carry `dir="ltr"` with `rtl:text-end` so leading `+` signs and email carets behave naturally in Arabic forms.

**Routing, i18n, and component surface**:
| Surface / Route / Helper | Type | Key inputs | Key outputs / behavior | Auth | Key errors / edge cases |
|---|---|---|---|---|---|
| `src/proxy.ts` | Next.js 16 proxy | Incoming HTTP request | Redirects `/` to `NEXT_LOCALE` cookie or `/ar`; preserves `/ar/...` and `/en/...`; bypasses `/api/*`, `/_next/*`, static files | Public | Unknown single segment path like `/fr` redirects to `/ar/fr` (which renders localized 404); never intercepts `/api/health` or webhooks |
| `src/i18n/routing.ts` | Config | Locales `["ar", "en"]`, default `"ar"` | `localePrefix: "always"`, `localeCookie` (`NEXT_LOCALE`) | N/A | Rejects unsupported locale via `hasLocale` check |
| `src/i18n/request.ts` + `src/components/providers/intl-provider.tsx` | Server + Client i18n | `requestLocale`, `messages` | Loads `messages/${locale}.json`, sets `timeZone: "Africa/Cairo"`, logs via `logger.warn` (server, zero PII) or `console.warn` (client dev), returns `[MISSING: ${[namespace, key].filter(Boolean).join(".")}]` | N/A | Thin client `IntlProvider` preserves `getMessageFallback` and `onError` across the RSC boundary; zero silent cross language fallback |
| `src/app/[locale]/layout.tsx` + `not-found.tsx` + `[...rest]/page.tsx` | Root locale layout | `params: Promise<{ locale: string }>` | Sole owner of `<html>` and `<body>` (delete root `src/app/layout.tsx`, keep minimal `src/app/not-found.tsx`); localized `generateMetadata`; sets `lang`, `dir`, font variables, `DirectionProvider`, `IntlProvider`, and `Toaster` | Public | Invalid `[locale]` or unknown sub route renders localized RTL/LTR 404 via `[...rest]/page.tsx` -> `notFound()` |
| `src/app/[locale]/page.tsx` | Localized landing placeholder | `[locale]` | Localized Arabic and English starter screen linking to `/api/health` status and (in dev) `/[locale]/design-system` | Public | No hardcoded English strings inside `/ar` |
| `src/lib/format/time.ts` | Shared browser safe helper | `input: Date \| string`, `locale: "ar" \| "en"`, `mode: "time" \| "date" \| "dateTime"` (default `"dateTime"`) | Exports `CLINIC_TIMEZONE = "Africa/Cairo"` (re exported by `src/server/lib/time.ts`); formats with `numberingSystem: "latn"` and normalized ASCII spaces: `time` (`6:30 م` / `6:30 pm`), `date` (`15 يوليو 2026` / `15 Jul 2026`), `dateTime` (`15 يوليو 2026، 6:30 م` / `15 Jul 2026, 6:30 pm`) | N/A | Throws `RangeError` on invalid `Date`; `<CairoTime />` catches invalid input and renders safe `"—"` inside `<time>` |
| `src/lib/format/money.ts` | Shared browser safe helper | `amountMinor: number`, `locale: "ar" \| "en"`, `currency = "EGP"` | Integer math (`Math.trunc` / `% 100`) with comma thousands grouping and smart decimals: `1,250 ج.م` / `EGP 1,250`, `-120.50 ج.م` / `-EGP 120.50`; non EGP uses ISO code (`USD 120.50`) | N/A | Throws `RangeError` on non integer or `NaN`; handles `0` (`0 ج.م` / `EGP 0`) cleanly |
| `src/lib/format/phone.ts` | Shared browser safe helper | `phoneE164: string` | Formats Egyptian E.164 (`+201001234567` -> `+20 100 123 4567`) for readable display; returns non Egyptian numbers unchanged | N/A | Trims whitespace and safely returns raw input if non E.164 |
| `src/components/ui/*` | `shadcn/ui` primitives | Radix props + logical `className` | Initialized with `--base radix`; `Button`, `Input`, `Label`, `Textarea`, `Select`, `Field`, `Badge`, `Card`, `Table`, `Dialog`, `Sheet` (extended with `side="start"`), `DropdownMenu`, `Skeleton`, `Alert`, `Empty`, `Separator`, `Spinner`, `Sonner` (`theme="light"`, no `next-themes`, `dir={dir}`, `position={dir === "rtl" ? "bottom-left" : "bottom-right"}`) | N/A | Convert any upstream physical classes (`ml-auto`, `right-4`, `text-left`) to logical utilities; `DialogTitle`/`SheetTitle` always required |
| `src/components/shared/*` | Domain UI primitives | Typed props | `BidiIsolate` (`<bdi dir="ltr" className="tabular-nums">` for pure LTR tokens), `CairoTime` (`<time dateTime={isoUtc}>` with `<bdi><span dir="ltr">6:30</span> م</bdi>` in Arabic so `م` stays after digits), `EgpAmount` (`<bdi><span dir="ltr">-120.50</span> ج.م</bdi>` in Arabic), `StatusBadge` (`tone: "success" \| "warning" \| "destructive" \| "info" \| "neutral"` + `label` + helper map for `AppointmentStatus`/`ReminderStatus`), `DirectionalIcon` (`mirrorInRtl = true` default, forwards `data-icon` and `className`), `EmptyState` (`icon`, `title`, `description`, `action`), `ErrorState` (`title`, `description`, `onRetry`, optional `requestId` in `BidiIsolate`), `LoadingState` (`variant: "spinner" \| "skeleton"`), `LocaleSwitcher` (wrapped in `<Suspense>`) | N/A | Arabic UAX #9 suffix isolation prevents `الساعة م 6:30` and `ج.م 120` visual inversion; `<Suspense>` prevents static build errors on `useSearchParams()` |
| `src/components/layout/clinic-shell.tsx` | Layout component | `clinicName`, `navItems: { href, label, icon, badge? }[]`, `userSlot?`, `children` | Responsive desktop `start` sidebar (`w-64`, visible `lg` and above), mobile `Sheet` drawer (`side="start"`, closes on link click), sticky top bar with `LocaleSwitcher` and optional `userSlot` | N/A | Active nav matched by pathname prefix; long clinic names use `truncate` with zero horizontal overflow |
| `/[locale]/design-system` | Dev showcase route | `[locale]` (`ar` or `en`) | Interactive preview of tokens, typography scale, bidi samples (phones, Cairo times, EGP amounts in Arabic sentences), components, Zod 4 + `react-hook-form` demo, toasts, and `ClinicShell` | Dev only | Calls `notFound()` whenever `process.env.NODE_ENV === "production"` |

**Value sourcing**:
| Action / Component | Value produced / displayed | Source |
|---|---|---|
| `[locale]/layout.tsx` | HTML `lang`, `dir` (`rtl` or `ltr`), and localized `<title>` | `[locale]` route param validated against `routing.locales` (`ar` -> `rtl`, `en` -> `ltr`) + `messages/${locale}.json` metadata keys |
| `src/proxy.ts` redirect on `/` | Target locale prefix (`/ar` or `/en`) | `NEXT_LOCALE` cookie if valid in `routing.locales`, else default `"ar"` |
| `CairoTime` | Formatted 12 hour date/time (`ص`/`م` or `am`/`pm`) + `<time dateTime>` | UTC `Date \| string` prop converted via `CLINIC_TIMEZONE` (`Africa/Cairo`, moved to `src/lib/format/time.ts`) + active `useLocale()` with `numberingSystem: "latn"` |
| `EgpAmount` | Formatted currency string (`1,250 ج.م`, `-120.50 ج.م`, `EGP 1,250`) | Integer `amountMinor` prop (EGP piasters from Spec 0002) + optional `currency` (default `"EGP"`) + active `useLocale()` smart decimal and grouping rules |
| `BidiIsolate` / `formatPhoneDisplay` | Isolated LTR token inside RTL text (`+20 100 123 4567`, codes) | Caller E.164 string formatted via `src/lib/format/phone.ts` and wrapped in `<bdi dir="ltr">` |
| `StatusBadge` | Styled status pill | Caller `tone` (`success \| warning \| destructive \| info \| neutral`) + localized `label` (or domain status mapper) mapped to semantic CSS tokens |
| `LocaleSwitcher` | Target URL on language toggle | Current pathname from `next-intl` `usePathname()` + current `useSearchParams()` (inside `<Suspense>`), switched via `useRouter().replace()` |
| `src/i18n/request.ts` + `IntlProvider` | Missing translation text | `getMessageFallback` returning `[MISSING: ${[namespace, key].filter(Boolean).join(".")}]` (zero silent cross language fallback) |
| `/[locale]/design-system` | Production visibility gate | `process.env.NODE_ENV === "production"` (server side check calling `notFound()`) |

**Key invariants**:
- `src/app/[locale]/layout.tsx` is the single root owner of `<html>` and `<body>` (no duplicate `src/app/layout.tsx` shell) and wraps children in Radix `DirectionProvider` imported from the exact same `radix-ui` package used by `shadcn/ui` primitives.
- `src/proxy.ts` never intercepts `/api/*`, `/_next/*`, `/_vercel/*`, or static files containing a dot.
- `messages/ar.json` and `messages/en.json` maintain identical key hierarchies across starter namespaces (`common`, `nav`, `states`, `validation`, `designSystem`); missing keys render `[MISSING: ...]` loudly on both server and client instead of falling back to the other language.
- Formatting helpers in `src/lib/format/` (`time.ts`, `money.ts`, `phone.ts`) are pure, browser safe modules with zero Prisma or Node only imports (`src/server/lib/time.ts` re exports `CLINIC_TIMEZONE` from `src/lib/format/time.ts`).
- Arabic `CairoTime` and `EgpAmount` wrap only the numeric/clock token in `<span dir="ltr">` inside `<bdi>` (`<bdi><span dir="ltr">6:30</span> م</bdi>`, `<bdi><span dir="ltr">-120.50</span> ج.م</bdi>`) so Arabic suffixes never visually jump ahead of numbers under Unicode UAX #9.
- Money formatting uses integer division and modulo on minor units (never floating point multiplication or division).
- Layout CSS uses logical properties only (`ms`, `me`, `ps`, `pe`, `start`, `end`, `text-start`, `text-end`) and `flex gap-*` (no `space-x-*`/`space-y-*`), aside from the two explicitly documented exceptions (`tw-animate-css` slide keyframes and `dir="ltr"` on `tel`/`email` inputs).

**Security model**:
- Feature 4 introduces no authentication, user sessions, or patient data storage.
- The `/[locale]/design-system` showcase route contains fictional static strings only and is strictly disabled in production (`NODE_ENV === "production"` returns HTTP 404 via `notFound()`).
- `src/proxy.ts` excludes `/api/*` so authentication and Meta webhook signature verification in Release 1 receive unmodified raw HTTP requests.

**Critical test scenarios**:
- Happy path (RTL and LTR routing): Visiting `/` redirects to `/ar`; visiting `/ar/design-system` renders `html[lang="ar"][dir="rtl"]` and `/en/design-system` renders `html[lang="en"][dir="ltr"]` with zero horizontal overflow at desktop (`1280px`) and mobile (`375px`), verifies **AC-2**, **AC-7**, **AC-8**.
- API bypass: `GET /api/health` returns JSON directly without any locale redirect or HTML rewrite, verifies **AC-2**.
- Missing translation visibility: Requesting an undefined translation key in either a Server Component or a Client Component renders `[MISSING: ...]` rather than silently displaying the opposite language string, verifies **AC-3**.
- Bidi, Cairo time, phone, and EGP formatting: Formatting `2026-07-15T15:30:00Z` (Cairo DST, UTC+3) renders `6:30 م` / `15 يوليو 2026، 6:30 م` in Arabic and `6:30 pm` / `15 Jul 2026, 6:30 pm` in English with Western digits and ASCII spaces; formatting `125000` and `-12050` minor units renders `1,250 ج.م` / `EGP 1,250` and `-120.50 ج.م` / `-EGP 120.50`; Arabic `<CairoTime />` and `<EgpAmount />` keep `م` and `ج.م` after the digits in RTL reading order; phone numbers render as `+20 100 123 4567` inside `<bdi dir="ltr">`, verifies **AC-4**, **AC-6**.
- Accessibility and form validation: Opening `Dialog` and `Sheet` traps keyboard focus and closes on `Escape`; submitting an invalid form highlights fields with `aria-invalid="true"` and accessible error messages, verifies **AC-5**, **AC-6**.
- Production guard: Unit test verifies that when `NODE_ENV === "production"`, the `/[locale]/design-system` page invokes `notFound()`, verifies **AC-8**.

## Build plan

Ordered for the **Skateboard** approach: establish the written design contract and bilingual routing spine first, then pure formatters, then `shadcn/ui` and ClinicFlow primitives, then the reusable workspace shell and visual verification page.

1. Write root `design.md` documenting the Clinical Calm Teal palette (including solid `--destructive`, `--ring`, `--accent`, and `--sidebar-*`), `IBM Plex Sans Arabic` + `IBM Plex Sans` typography scale with Arabic safe line heights, spacing ladder, logical CSS conventions (plus the `tw-animate-css` slide and `dir="ltr"` tel/email exceptions), directional icon mirroring rules, and bidi isolation guidelines, satisfies **AC-1**.
2. Install UI and i18n dependencies (`next-intl`, `lucide-react`, `react-hook-form`, `@hookform/resolvers` `>= 5.1.0`, `sonner`, plus `shadcn/ui` initialized with `--base radix`), wire `next-intl` plugin in `next.config.ts`, `src/proxy.ts`, `src/i18n/routing.ts`, `src/i18n/request.ts` (`timeZone: "Africa/Cairo"`), `src/i18n/navigation.ts`, client `IntlProvider`, and starter `messages/ar.json` + `messages/en.json` with loud missing key handling, satisfies **AC-2**, **AC-3**.
3. Remove root `src/app/layout.tsx`, add minimal `src/app/not-found.tsx`, and create `src/app/[locale]/layout.tsx`, `src/app/[locale]/not-found.tsx`, `src/app/[locale]/[...rest]/page.tsx`, and localized `src/app/[locale]/page.tsx` with `IBM_Plex_Sans_Arabic` and `IBM_Plex_Sans` on `<html>`, Tailwind CSS 4 `--font-active-sans` switching and Clinical Calm Teal tokens in `src/app/globals.css`, Radix `DirectionProvider`, `IntlProvider`, and light only RTL aware `Toaster`, satisfies **AC-1**, **AC-2**, **AC-5**.
4. Build pure browser safe formatting modules (`src/lib/format/time.ts` exporting `CLINIC_TIMEZONE` and re exported by `src/server/lib/time.ts`, `src/lib/format/money.ts`, and `src/lib/format/phone.ts`) with Vitest unit tests covering Cairo DST transitions, `U+202F` normalization, thousands grouping, negative/zero/non EGP values, and Egyptian phone formatting, satisfies **AC-4**.
5. Add the Release 1 `shadcn/ui` starter primitives (`Button`, `Input`, `Label`, `Textarea`, `Select`, `Field`, `Badge`, `Card`, `Table`, `Dialog`, `Sheet` with `side="start"`, `DropdownMenu`, `Skeleton`, `Alert`, `Empty`, `Separator`, `Spinner`, `Sonner` without `next-themes`), converting any upstream physical classes to logical utilities, satisfies **AC-5**.
6. Build ClinicFlow composite UI primitives (`BidiIsolate`, `CairoTime`, `EgpAmount`, `StatusBadge`, `DirectionalIcon`, `EmptyState`, `ErrorState`, `LoadingState`, `LocaleSwitcher` inside `<Suspense>`) and the responsive `ClinicShell` layout (`w-64` desktop `start` sidebar at `lg`, mobile `Sheet` drawer closing on navigation, sticky top bar), satisfies **AC-4**, **AC-6**, **AC-7**.
7. Build the development only `/[locale]/design-system` showcase route (guarded by `NODE_ENV === "production"` -> `notFound()` with a Vitest test) and add Playwright smoke checks verifying `/ar/design-system`, `/en/design-system`, locale switching, and `/api/health` bypass, satisfies **AC-2**, **AC-7**, **AC-8**.

## Consequences

**Positive**:
- Every Release 1 through Release 4 screen inherits Arabic RTL, English LTR, bidi safety, Cairo 12 hour time formatting, and EGP money formatting from day one without retrofitting.
- Putting all UI primitives in `src/components/ui/` via `shadcn/ui` keeps full source ownership in the repository with zero opaque third party theme lock in.
- A development only `/[locale]/design-system` route lets both developers and Playwright verify RTL mirroring, bidi isolation, and contrast before real clinic screens exist.

**Negative / tradeoffs**:
- Adding the full Release 1 `shadcn/ui` starter kit (`Table`, `Dialog`, `Sheet`, `Select`, `DropdownMenu`, `Field`, `Sonner`) makes Feature 4 larger than a minimal token only setup, even though it prevents piecemeal setup churn during Release 1.
- Relying on `design.md` guidelines rather than automated CI lint rules for physical CSS classes and translation key parity keeps tooling simple now, but means developers and `/check verify` must actively watch for accidental `ml-`/`mr-` classes or missing Arabic keys.
- Light mode only in Release 1 defers dark mode polish, though structuring all colors as semantic CSS variables keeps dark mode straightforward to add later.

**Neutral**:
- Existing root `src/app/layout.tsx` is removed so `src/app/[locale]/layout.tsx` is the single root `<html>`/`<body>` owner (with a minimal `src/app/not-found.tsx` and localized `src/app/[locale]/not-found.tsx`), and `src/app/page.tsx` moves to `src/app/[locale]/page.tsx`.
- `CLINIC_TIMEZONE` moves to browser safe `src/lib/format/time.ts` and is re exported by `src/server/lib/time.ts`, which remains the server side helper for database `DATE` conversion (`toClinicLocalDate`).

## Follow-up

- [ ] `next-intl-app-router`, `ask-sonner`, `react-hook-form`, and `web-design-guidelines` conventions are installed in `.agents/skills/` but not yet listed in root `AGENTS.md` `## Agent skills`; add them during `/sync` after Feature 4 ships.
- [ ] In Feature 5 (`Authentication & clinic workspace`), connect `ClinicShell` top bar slots to the authenticated clinic name, staff role badge, and sign out action, and sync `Clinic.locale` with `NEXT_LOCALE`.
- [ ] When adding dark mode in a future release, populate the `.dark` semantic CSS variable block in `src/app/globals.css` and add a theme toggle beside `LocaleSwitcher`.

## Rationale

Reasoning and options considered: see [rationale.md](rationale.md).
