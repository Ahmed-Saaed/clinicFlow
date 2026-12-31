# ClinicFlow Design System

**Source**: Spec 0003 (Design system and bilingual UI foundation)
**Character**: Clinical Calm Teal, trustworthy, high contrast, calm operational clarity for busy private clinic desks in Egypt
**Mode**: Light mode for Release 1 (semantic CSS custom properties structured for a future `.dark` block)
**Token source of truth**: [src/app/globals.css](src/app/globals.css)

## Build mandate

Every screen in ClinicFlow serves clinic receptionists and owners working fast in Arabic (RTL) or English (LTR). Pages must feel calm, structured, and immediately legible without decorative noise.

- **No raw colors**: Always use semantic Tailwind tokens (`bg-background`, `bg-card`, `text-foreground`, `text-muted-foreground`, `bg-primary`, `text-primary-foreground`, `border-border`) or ClinicFlow semantic status tokens (`--status-success-*`, `--status-warning-*`, `--status-destructive-*`, `--status-info-*`, `--status-neutral-*`).
- **Complete product surfaces**: Every page uses `ClinicShell` (or an intentional public layout), clear page hierarchy, and explicit loading, empty, error, and validation states. Never leave a bare form or unstyled element floating on an empty canvas.
- **Bilingual parity**: Every visible label, status, empty state, validation message, and page title comes from `messages/ar.json` and `messages/en.json`. Never hardcode English strings into Arabic screens, and never fall back silently across languages.
- **Zero clinical data**: Design only operational surfaces (schedules, delivery statuses, stock counts, supplier quotes, insurer turnaround times). Never add fields or layouts for medical notes, diagnoses, or clinical files.

## Color roles (Clinical Calm Teal)

Exact token values live in [src/app/globals.css](src/app/globals.css). Light mode roles:

- **Canvas and surfaces**: Soft slate canvas (`--background`), crisp white elevated cards and panels (`--card`, `--popover`, `--sidebar`), subtle cool borders (`--border`, `--input`), neutral secondary fills (`--secondary`, `--muted`).
- **Ink and contrast**: Deep slate primary ink (`--foreground`) and WCAG AA muted ink (`--muted-foreground`, contrast >= 4.5:1 on both white and soft slate).
- **Brand and interactive accent**: Deep clinical teal (`--primary`) with white ink (`--primary-foreground`), light teal hover tint (`--accent`, `--sidebar-accent`) with deep teal ink (`--accent-foreground`), and a 2px teal keyboard focus ring (`--ring`).
- **Destructive actions**: Solid red (`--destructive`) with white ink (`--destructive-foreground`) for destructive buttons and invalid field borders. Kept separate from soft pastel status badges and alerts.
- **Semantic status tokens** (soft background, high contrast foreground, crisp border for `StatusBadge` and `Alert`):
  - `success` (`CONFIRMED`, `DELIVERED`, `READ`): emerald soft surface
  - `warning` (`SCHEDULED`, `SENT`, `PENDING`): amber soft surface
  - `destructive` (`FAILED`, `CANCELLED`, `NO_SHOW`): rose/red soft surface
  - `info` (`BOOKED`): teal soft surface
  - `neutral` (`SEEN`, `SKIPPED`): slate soft surface

## Typography

- **Arabic primary**: `IBM Plex Sans Arabic` (weights 400, 500, 600, 700, CSS variable `--font-ibm-plex-arabic`)
- **Latin primary**: `IBM Plex Sans` (weights 400, 500, 600, 700, CSS variable `--font-ibm-plex-latin`)
- **Portal inheritance**: Both font variables are attached to `<html>` in `src/app/[locale]/layout.tsx` alongside `lang` and `dir`, so Radix portals (`Dialog`, `Sheet`, `Select`, `DropdownMenu`, `Toaster`) inherit the active font stack and direction automatically.
- **Active stack switching**: `html[lang="ar"]` resolves `--font-active-sans` to Arabic first then Latin; `html[lang="en"]` resolves Latin first then Arabic. Tailwind CSS 4 maps `--font-sans` to `var(--font-active-sans)`.
- **Type scale (Arabic safe line heights so ascenders and diacritics never clip)**:
  - Page title: `24px` (`1.5rem`, `text-2xl`), `font-semibold`, line height `1.35`
  - Section heading: `18px` (`1.125rem`, `text-lg`), `font-semibold`, line height `1.4`
  - Card title: `16px` (`1rem`, `text-base`), `font-semibold`, line height `1.45`
  - Body: `14px` (`0.875rem`, `text-sm`), `font-normal`, line height `1.6`
  - Label and caption: `12px` (`0.75rem`, `text-xs`), `font-medium`, line height `1.5`
- **Tabular numerals**: Apply `tabular-nums` to all times, counts, phone numbers, and EGP amounts so table columns align cleanly.

## Spacing, radius, and layout

- **Spacing ladder**: 4px base increments (`4`, `8`, `12`, `16`, `24`, `32px`). Use `flex` or `grid` with `gap-*` (never `space-x-*` or `space-y-*`).
- **Border radius**: Default radius `0.5rem`. Cards and dialogs use `rounded-lg`; buttons and inputs use `rounded-md`; pills and status badges use `rounded-full`.
- **Workspace shell (`ClinicShell`)**: Logical `start` sidebar (`w-64`, `256px`) visible on `lg` and above, slide over `Sheet` drawer (`side="start"`, closing automatically on navigation) on smaller viewports, and a sticky top bar (`h-14`) holding the clinic name (`truncate`), `LocaleSwitcher`, and optional user menu slot.

## Logical CSS and RTL rules

Use logical Tailwind utilities everywhere so Arabic RTL and English LTR mirror cleanly without per component overrides:

- **Allowed**: `ms-*`, `me-*`, `ps-*`, `pe-*`, `start-*`, `end-*`, `text-start`, `text-end`, `border-s`, `border-e`, `rounded-s-*`, `rounded-e-*`, `flex gap-*`, `size-*`.
- **Banned for layout**: `ml-*`, `mr-*`, `pl-*`, `pr-*`, `left-*`, `right-*`, `text-left`, `text-right`, `border-l`, `border-r`, `rounded-l-*`, `rounded-r-*`, `space-x-*`, `space-y-*`.
- **Two narrow documented exceptions**:
  1. `tw-animate-css` slide keyframes on `SheetContent` have no logical equivalents, so `side="start"` uses `ltr:data-[state=open]:slide-in-from-left rtl:data-[state=open]:slide-in-from-right` (and matching exit classes).
  2. `<Input type="tel">` and `<Input type="email">` carry `dir="ltr"` with `rtl:text-end` so leading `+` signs and email carets behave naturally inside Arabic forms.

## Directional icon mirroring

Use `DirectionalIcon` (from `src/components/shared/directional-icon.tsx`) whenever an icon conveys direction or progression.

- **Mirror in RTL (`mirrorInRtl={true}`, default)**: arrows (`ArrowRight`, `ArrowLeft`, `ArrowUpRight`), chevrons (`ChevronRight`, `ChevronLeft`), reply/forward/log out/send arrows, and sidebar collapse arrows.
- **Never mirror (`mirrorInRtl={false}` or render directly)**: brand marks, checkmarks (`Check`, `CheckCircle2`), clocks (`Clock`), phones (`Phone`), search magnifying glasses (`Search`), warning triangles (`AlertTriangle`), and question marks.

## Bidirectional (bidi) text isolation

Numbers, phone numbers, dates, times, and EGP amounts inside Arabic sentences must follow Unicode UAX #9 safe isolation:

- **Pure LTR tokens** (Egyptian phone numbers like `+20 100 123 4567`, request IDs, service codes, emails): wrap with `<BidiIsolate>` (`<bdi dir="ltr" className="tabular-nums">`).
- **Arabic times (`CairoTime`)**: always format in `Africa/Cairo` with Western digits (`0` to `9`) and normalized ASCII spaces. In Arabic, wrap only the clock/date digits in `<span dir="ltr">` inside `<bdi>` (`<bdi><span dir="ltr">6:30</span> م</bdi>`) so `ص`/`م` stays in natural RTL reading order after the time instead of flipping ahead of it.
- **Arabic EGP amounts (`EgpAmount`)**: format from integer minor units (`unitPriceMinor`) with comma thousands grouping, prefix minus sign, and smart decimals (`1,250 ج.م`, `-120.50 ج.م`). In Arabic, wrap only the numeric figure in `<span dir="ltr">` inside `<bdi>` (`<bdi><span dir="ltr">-120.50</span> ج.م</bdi>`) so `ج.م` stays in natural RTL order.

## Accessibility and interaction rules

- Every `Dialog` and `Sheet` includes an accessible title (`DialogTitle`, `SheetTitle`), traps keyboard focus while open, and closes on `Escape`.
- Forms compose `FieldGroup`, `Field`, `FieldLabel`, `FieldDescription`, and `FieldError`, setting `data-invalid` on `Field` and `aria-invalid` on the input control.
- `DirectionProvider` from `radix-ui` wraps the application in `src/app/[locale]/layout.tsx` using the active `dir` (`rtl` or `ltr`) so Radix keyboard navigation and floating alignment follow the active locale.
- `Toaster` (Sonner) renders once in `src/app/[locale]/layout.tsx` with `theme="light"`, `dir={dir}`, and `position={dir === "rtl" ? "bottom-left" : "bottom-right"}`.
