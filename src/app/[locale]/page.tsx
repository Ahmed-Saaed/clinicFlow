import NextLink from "next/link";
import { use } from "react";
import { Activity, ArrowRight, LogIn, Palette } from "lucide-react";
import { useTranslations } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { DirectionalIcon } from "@/components/shared/directional-icon";
import { LocaleSwitcher } from "@/components/shared/locale-switcher";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Link } from "@/i18n/navigation";

interface LocaleHomePageProps {
  params: Promise<{ locale: string }>;
}

/**
 * Localized starter home route (`/[locale]`).
 *
 * Replaced in Release 2 by the public landing page and interactive sandbox demo.
 * Provides direct links to `/api/health` and (outside production) `/[locale]/design-system`.
 */
export default function LocaleHomePage({ params }: LocaleHomePageProps) {
  const { locale } = use(params);
  setRequestLocale(locale);

  const tCommon = useTranslations("common");
  const showDesignSystem = process.env.NODE_ENV !== "production";

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <header className="sticky top-0 z-20 border-b border-border bg-card/95 backdrop-blur-xs">
        <div className="mx-auto flex h-14 max-w-4xl items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex size-8 items-center justify-center rounded-md bg-primary text-sm font-bold text-primary-foreground">
              CF
            </div>
            <span className="text-base font-semibold text-foreground">
              {tCommon("appName")}
            </span>
          </div>
          <LocaleSwitcher />
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col justify-center gap-6 px-4 py-12 sm:px-6">
        <Card>
          <CardHeader className="gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <StatusBadge tone="success" label={tCommon("statuses.CONFIRMED")} />
              <span className="text-xs font-medium text-muted-foreground">
                {tCommon("tagline")}
              </span>
            </div>
            <CardTitle className="text-2xl font-semibold leading-[1.35]">
              {tCommon("foundationReadyTitle")}
            </CardTitle>
            <CardDescription className="text-sm leading-[1.6]">
              {tCommon("foundationReadyDescription")}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex flex-wrap items-center gap-3">
              <Button asChild>
                <Link href="/sign-in">
                  <LogIn data-icon="inline-start" aria-hidden="true" />
                  {tCommon("signInLink")}
                  <DirectionalIcon icon={ArrowRight} data-icon="inline-end" />
                </Link>
              </Button>
              {showDesignSystem ? (
                <Button variant="outline" asChild>
                  <Link href="/design-system">
                    <Palette data-icon="inline-start" aria-hidden="true" />
                    {tCommon("designSystemLink")}
                  </Link>
                </Button>
              ) : null}
              <Button variant="outline" asChild>
                <NextLink href="/api/health" prefetch={false}>
                  <Activity data-icon="inline-start" aria-hidden="true" />
                  {tCommon("healthCheckLink")}
                </NextLink>
              </Button>
            </div>
          </CardContent>
          <CardFooter className="border-t border-border pt-4 text-xs text-muted-foreground">
            {tCommon("metadataDescription")}
          </CardFooter>
        </Card>
      </main>
    </div>
  );
}
