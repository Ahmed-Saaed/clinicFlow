import { createNavigation } from "next-intl/navigation";
import { routing } from "@/i18n/routing";

/**
 * Locale-aware navigation helpers for ClinicFlow.
 *
 * Always import `Link`, `redirect`, `usePathname`, `useRouter`, and `getPathname`
 * from this module instead of `next/link` or `next/navigation` so internal links
 * preserve the active `/ar` or `/en` prefix.
 */
export const { Link, redirect, usePathname, useRouter, getPathname } =
  createNavigation(routing);
