"use client";

import { Suspense } from "react";
import { Globe } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { usePathname, useRouter } from "@/i18n/navigation";
import type { AppLocale } from "@/i18n/routing";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface LocaleSwitcherProps {
  className?: string;
}

/**
 * Inner switcher that reads the current pathname and query string via
 * `useSearchParams()` and replaces the route in the opposite locale.
 */
function LocaleSwitcherInner({ className }: LocaleSwitcherProps) {
  const locale = useLocale() as AppLocale;
  const tCommon = useTranslations("common");
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();

  const nextLocale: AppLocale = locale === "ar" ? "en" : "ar";
  const nextLabel =
    nextLocale === "ar" ? tCommon("switchToArabic") : tCommon("switchToEnglish");

  function handleSwitch() {
    const query = searchParams.toString();
    const target = query ? `${pathname}?${query}` : pathname;
    router.replace(target, { locale: nextLocale });
  }

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={handleSwitch}
      aria-label={tCommon("switchLocaleLabel")}
      className={cn("gap-1.5 font-medium", className)}
    >
      <Globe data-icon="inline-start" aria-hidden="true" />
      <span>{nextLabel}</span>
    </Button>
  );
}

/**
 * One-click Arabic/English locale switcher preserving the active route and query params.
 *
 * Wrapped in `<Suspense>` so Next.js static prerendering never fails on `useSearchParams()`.
 */
export function LocaleSwitcher({ className }: LocaleSwitcherProps) {
  return (
    <Suspense
      fallback={
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled
          className={cn("gap-1.5 font-medium", className)}
        >
          <Globe data-icon="inline-start" aria-hidden="true" />
          <span className="inline-block w-12" />
        </Button>
      }
    >
      <LocaleSwitcherInner className={className} />
    </Suspense>
  );
}
