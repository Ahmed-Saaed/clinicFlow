import type { Metadata } from "next";
import { CalendarClock, ShieldCheck, Building2 } from "lucide-react";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { SignInForm } from "@/components/auth/sign-in-form";
import { LocaleSwitcher } from "@/components/shared/locale-switcher";
import { StatusBadge } from "@/components/shared/status-badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { redirect } from "@/i18n/navigation";
import { getOptionalAuthContext } from "@/server/auth/session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  robots: {
    index: false,
    follow: false,
  },
};

interface SignInPageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ next?: string | string[] }>;
}

/**
 * Validates the optional `next` query parameter so post-sign-in redirects
 * can never leave ClinicFlow or open-redirect to an external URL.
 */
function sanitizeNextPath(rawNext: string | string[] | undefined): string {
  const candidate = Array.isArray(rawNext) ? rawNext[0] : rawNext;
  if (!candidate) {
    return "/desk";
  }

  const trimmed = candidate.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) {
    return "/desk";
  }

  // Strip an explicit locale prefix if supplied so next-intl routing adds it once.
  const stripped = trimmed.replace(/^\/(ar|en)(?=\/|$)/, "") || "/desk";
  if (stripped === "/sign-in" || stripped.startsWith("/api/")) {
    return "/desk";
  }

  return stripped;
}

/**
 * Localized staff sign-in screen (`/[locale]/sign-in`).
 *
 * Redirects already authenticated staff straight to their workspace.
 */
export default async function SignInPage({ params, searchParams }: SignInPageProps) {
  const { locale } = await params;
  const resolvedSearchParams = await searchParams;
  setRequestLocale(locale);

  const nextPath = sanitizeNextPath(resolvedSearchParams.next);
  const existingSession = await getOptionalAuthContext();

  if (existingSession) {
    redirect({ href: nextPath, locale });
  }

  const tCommon = await getTranslations("common");
  const tAuth = await getTranslations("auth");

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <header className="sticky top-0 z-20 border-b border-border bg-card/95 backdrop-blur-xs">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex size-8 items-center justify-center rounded-md bg-primary text-sm font-bold text-primary-foreground">
              CF
            </div>
            <div className="flex flex-col">
              <span className="text-sm font-semibold leading-tight text-foreground">
                {tCommon("appName")}
              </span>
              <span className="text-xs text-muted-foreground">
                {tCommon("tagline")}
              </span>
            </div>
          </div>
          <LocaleSwitcher />
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-5xl flex-1 items-center px-4 py-10 sm:px-6">
        <div className="grid w-full items-stretch gap-6 lg:grid-cols-12">
          {/* Operational trust and context panel */}
          <section className="flex flex-col justify-between gap-6 rounded-lg border border-border bg-card p-6 lg:col-span-6 lg:p-8">
            <div className="flex flex-col gap-4">
              <div>
                <StatusBadge tone="info" label={tAuth("badgeLabel")} />
              </div>
              <h1 className="text-2xl font-semibold leading-[1.35] text-foreground">
                {tAuth("brandHeadline")}
              </h1>
              <p className="text-sm leading-[1.6] text-muted-foreground">
                {tAuth("brandDescription")}
              </p>
            </div>

            <ul className="flex flex-col gap-4 border-t border-border pt-6">
              <li className="flex items-start gap-3">
                <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md bg-accent text-accent-foreground">
                  <ShieldCheck className="size-4" aria-hidden="true" />
                </div>
                <span className="text-sm leading-[1.6] text-foreground">
                  {tAuth("highlightZeroClinical")}
                </span>
              </li>
              <li className="flex items-start gap-3">
                <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md bg-accent text-accent-foreground">
                  <CalendarClock className="size-4" aria-hidden="true" />
                </div>
                <span className="text-sm leading-[1.6] text-foreground">
                  {tAuth("highlightCairoTime")}
                </span>
              </li>
              <li className="flex items-start gap-3">
                <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md bg-accent text-accent-foreground">
                  <Building2 className="size-4" aria-hidden="true" />
                </div>
                <span className="text-sm leading-[1.6] text-foreground">
                  {tAuth("highlightPrivateAccess")}
                </span>
              </li>
            </ul>
          </section>

          {/* Sign-in form card */}
          <Card className="flex flex-col justify-between lg:col-span-6">
            <CardHeader className="gap-1.5">
              <CardTitle className="text-xl font-semibold leading-[1.35]">
                {tAuth("pageTitle")}
              </CardTitle>
              <CardDescription className="text-sm leading-[1.6]">
                {tAuth("pageDescription")}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <SignInForm nextPath={nextPath} />
            </CardContent>
            <CardFooter className="border-t border-border pt-4">
              <p className="text-xs leading-[1.5] text-muted-foreground">
                {tAuth("conciergeNote")}
              </p>
            </CardFooter>
          </Card>
        </div>
      </main>
    </div>
  );
}
