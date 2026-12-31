# 0003. Rationale: Design system and bilingual UI foundation

## Context

ClinicFlow is an administrative operations platform for small private clinics in Egypt. Receptionists spend all day on the Desk screen managing appointments, WhatsApp reminder statuses, phone numbers, and EGP supplier prices, primarily in Arabic (right to left) with full English (left to right) support for bilingual staff and portfolio demos.

Retrofitting Arabic RTL onto an English first codebase is notoriously expensive: physical CSS margins (`ml-`, `mr-`, `left`, `right`), unisolated phone numbers and timestamps that scramble inside Arabic sentences, unmirrored directional icons, and inconsistent font metrics break across every screen at once. At the same time, ClinicFlow follows a Skateboard build approach, meaning Release 1 needs to reach a real pilot clinic quickly without over engineering a bespoke component library from scratch.

Spec 0001 already selected Tailwind CSS 4, `shadcn/ui`, `next-intl`, and `date-fns` with `@date-fns/tz`, and Spec 0002 established UTC timestamps, `Africa/Cairo` clinic time, integer EGP minor units, and `Clinic.locale` (`ar` or `en`). Feature 4 must turn those high level choices into concrete visual tokens, routing rules, shared formatters, and accessible base components before Release 1 feature screens begin.

## Options considered

### Option 1: Full Release 1 UI foundation with `design.md`, `next-intl` prefixed routing, Radix `shadcn/ui` starter kit, bidi formatters, and `ClinicShell`

Define the Clinical Calm Teal visual language in `design.md`, configure always prefixed `/ar/...` and `/en/...` routing via `next-intl` and Next.js 16 `src/proxy.ts`, load `IBM Plex Sans Arabic` paired with `IBM Plex Sans`, install the Release 1 `shadcn/ui` starter kit on Radix UI (with `react-hook-form`, Zod 4, `sonner`, and `lucide-react`), build pure Cairo/EGP/bidi primitives and the responsive `ClinicShell`, and expose a development only `/[locale]/design-system` showcase route.

**Pros**:
- Solves Arabic RTL, bidi isolation, Cairo 12 hour formatting, and EGP smart decimal display once in shared primitives before any Release 1 screen is written.
- Radix UI `DirectionProvider` and `shadcn/ui` give mature keyboard accessibility, focus trapping, and full source ownership in `src/components/ui/`.
- Always prefixed `/ar` and `/en` URLs make language state explicit for bookmarks, clinic sharing, and Release 2 SEO without ambiguous cookie only URLs.
- The development only `/[locale]/design-system` route allows immediate visual verification in both directions before auth or data screens exist.

**Cons**:
- Upfront scope is larger than a minimal token only foundation, adding ~18 UI primitive files before the first business screen ships.
- Skipping automated CI tests for physical CSS classes and translation parity relies on discipline in `design.md` and `/check verify` reviews to catch regressions.

### Option 2: Minimal tokens and `next-intl` only (defer starter components and `ClinicShell` to Release 1)

Ship only `design.md`, `next-intl` routing, `BidiIsolate`, `CairoTime`, `EgpAmount`, and 4 or 5 basic components (`Button`, `Input`, `Card`, `Badge`, `Alert`), adding `Table`, `Dialog`, `Sheet`, `Select`, `ClinicShell`, and form wiring later inside Features 5 through 8.

**Pros**:
- Smallest possible Feature 4 diff and fastest initial merge.
- Avoids installing any component before a concrete screen immediately renders it.

**Cons**:
- Forces Features 5, 6, and 8 to mix foundational shell/component setup with authentication and appointment business logic, slowing Release 1 feature delivery.
- Delays verifying complex RTL overlays (`Sheet` drawer, `Dialog`, `Select`, `DropdownMenu`) until late in Release 1, when layout fixes are noisier.

### Option 3: Base UI primitives with Eastern Arabic numerals and light plus dark mode from day one

Use Base UI as the `shadcn/ui` primitive engine instead of Radix UI, render Eastern Arabic digits (`٠` to `٩`) on Arabic screens, and build full light and dark theme switching in Feature 4.

**Pros**:
- Lighter primitive bundle than Radix UI and full dark mode support immediately for users who prefer dark themes.
- Eastern Arabic numerals feel traditional in literary Arabic copy.

**Cons**:
- Base UI has a smaller community ecosystem for RTL edge cases compared to Radix UI's battle tested `DirectionProvider`.
- Egyptian clinic receptionists and finance staff routinely scan Western digits (`0` to `9`) for phone numbers, appointment times, and EGP invoices; mixing Eastern digits with LTR phone numbers increases visual friction.
- Maintaining and visually QA testing both light and dark themes across both RTL and LTR doubles the visual surface area during the Skateboard phase (4 combinations instead of 2).

## Rationale

Option 1 directly matches ClinicFlow's constraints. Because Arabic RTL is a day one requirement across every screen, verifying complex interactive primitives (`Sheet`, `Dialog`, `Select`, `DropdownMenu`, `Table`, and the `ClinicShell` sidebar) in both directions once in Feature 4 prevents RTL bugs from leaking into Release 1 authentication, CSV import, and the Desk screen.

Clinical Calm Teal (`#0F766E` primary on `#F8FAFC` slate canvas with `#FFFFFF` cards) keeps contrast high and eye strain low for receptionists keeping the Desk screen open all day, while reserving `.dark` CSS variable hooks lets dark mode arrive cleanly later without doubling Skateboard QA effort now. Pairing `IBM Plex Sans Arabic` with `IBM Plex Sans` gives matched Arabic and Latin x heights and clean tabular numerals, and using Western digits (`0` to `9`) with smart EGP decimals (`120 ج.م` / `120.50 ج.م`) matches how Egyptian clinics read times, phones, and prices in practice.

Choosing Radix UI for `shadcn/ui`, `lucide-react` for icons, `react-hook-form` with Zod 4 for forms, and `sonner` for toasts sticks to boring, proven defaults with strong RTL support. Using `next-intl` with always prefixed `/ar` and `/en` routes in `src/proxy.ts` (strictly excluding `/api/*`) protects Release 1 Meta webhooks and Inngest callbacks while keeping URLs deterministic. Finally, enforcing loud `[MISSING: key]` fallback with zero silent cross language fallback honors the strict bilingual product rule while keeping Feature 4's CI setup lightweight per your preference.
