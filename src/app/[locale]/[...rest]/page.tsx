import { notFound } from "next/navigation";

/**
 * Catch-all route inside `[locale]` so any unknown path (such as `/ar/unknown`
 * or `/fr` redirected to `/ar/fr`) renders the localized `not-found.tsx` inside
 * `[locale]/layout.tsx` with the active RTL/LTR direction and ClinicFlow fonts.
 */
export default function CatchAllNotFoundPage() {
  notFound();
}
