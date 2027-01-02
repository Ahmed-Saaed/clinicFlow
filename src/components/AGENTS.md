# UI Components (`src/components/`)

Governing spec: [0003 Design system and bilingual UI foundation](../../docs/specs/0003-design-system-and-ui-foundation/index.md)
Design direction: [design.md](../../design.md) · Semantic tokens: [src/app/globals.css](../app/globals.css)

## Structure

- `ui/`: Radix based `shadcn/ui` primitives (`Button`, `Input`, `Label`, `Textarea`, `Select`, `Field`, `Badge`, `Card`, `Table`, `Dialog`, `Sheet`, `Tooltip`, `DropdownMenu`, `Skeleton`, `Alert`, `Empty`, `Separator`, `Spinner`, `Sonner`).
- `shared/`: ClinicFlow domain UI primitives (`BidiIsolate`, `CairoTime`, `EgpAmount`, `PriceObservationDisplay`, `StatusBadge`, `DirectionalIcon`, `EmptyState`, `ErrorState`, `LoadingState`, `LocaleSwitcher`).
- `layout/`: Responsive `ClinicShell` workspace layout (desktop `w-64` logical `start` sidebar, mobile `Sheet` drawer with `side="start"`, sticky top bar).
- `providers/`: Client `IntlProvider` preserving loud `[MISSING: ...]` translation fallbacks across the RSC boundary.
- `design-system/`: Development only visual showcase rendered at `/[locale]/design-system`.
- `public/`: Bilingual `PublicShell` and one click sandbox demo launcher for landing, privacy, and terms pages.
- `workspace/`: Authenticated `WorkspaceShell`, `DemoSandboxBanner`, `NotificationBell`, and clinic settings panels.
- `appointments/`, `desk/`, `measurement/`, `materials/`, `approvals/`: Feature workspace screens and logical `side="end"` drawers (`ReminderDrawer`, `MaterialLedgerDrawer`, `MaterialPricesDrawer`, `PriceAlertRulesPanel`, `ApprovalDetailDrawer`).

## Conventions

- **Logical CSS only**: use `ms-*`, `me-*`, `ps-*`, `pe-*`, `start-*`, `end-*`, `text-start`, `text-end`, `border-s`, `border-e`, and `flex gap-*` (no `ml-`, `mr-`, `pl-`, `pr-`, `left-`, `right-`, `space-x-`, `space-y-`). Only two exceptions exist: `tw-animate-css` slide keyframes on `SheetContent` and `dir="ltr"` with `rtl:text-end` on `type="tel"` and `type="email"` in `Input`.
- **UAX #9 safe bidi**: wrap phone numbers, IDs, and codes in `BidiIsolate`; render UTC timestamps through `CairoTime`, integer EGP minor units through `EgpAmount`, and supplier prices through `PriceObservationDisplay` (always paired with observed date and source type) so Arabic suffixes (`ص`, `م`, `ج.م`) never flip ahead of digits.
- **Icons**: mirror directional icons (arrows, chevrons) in RTL with `DirectionalIcon`; never mirror checkmarks, phones, clocks, or logos.
- **Overlays & toasts**: every `Dialog` and `Sheet` requires a Title (`DialogTitle`/`SheetTitle`); `Toaster` in `ui/sonner.tsx` hardcodes `theme="light"` (no `next-themes`) and is mounted once in `src/app/[locale]/layout.tsx`.
- **Forms**: compose `FieldGroup`, `Field`, `FieldLabel`, `FieldDescription`, and `FieldError` with `data-invalid` on `Field` and `aria-invalid` on the control; use `react-hook-form` with `zodResolver`.

_Drafted by /sync from the introducing change, worth a quick human pass._
