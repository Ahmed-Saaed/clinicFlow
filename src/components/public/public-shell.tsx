"use client";

import { useState, type ReactNode } from "react";
import { Mail, Menu, ShieldCheck } from "lucide-react";
import { useTranslations } from "next-intl";
import { DemoLaunchButton } from "@/components/public/demo-launch-button";
import { BidiIsolate } from "@/components/shared/bidi-isolate";
import { LocaleSwitcher } from "@/components/shared/locale-switcher";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Link } from "@/i18n/navigation";

interface PublicShellProps {
  children: ReactNode;
  demoEnabled: boolean;
  contactEmail: string;
}

/**
 * Shared public layout shell for `/[locale]`, `/[locale]/privacy`, and `/[locale]/terms`.
 *
 * Includes a sticky header with brand mark, section anchor links, `LocaleSwitcher`,
 * Sign in link, primary Try Live Demo button, mobile slide-over `Sheet` drawer
 * (`side="start"`), and a structured bilingual footer with Law 151 legal links.
 */
export function PublicShell({ children, demoEnabled, contactEmail }: PublicShellProps) {
  const tCommon = useTranslations("common");
  const tPublic = useTranslations("public");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const navLinks = [
    { href: "/#features" as const, label: tPublic("navFeatures") },
    { href: "/#how-it-works" as const, label: tPublic("navHowItWorks") },
    { href: "/#privacy-trust" as const, label: tPublic("navTrust") },
    { href: "/#sandbox" as const, label: tPublic("navSandbox") },
  ];

  const currentYear = new Date().getFullYear();

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      {/* Sticky public header */}
      <header className="sticky top-0 z-30 border-b border-border bg-card/95 backdrop-blur-xs">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex items-center gap-3">
            {/* Mobile navigation drawer */}
            <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
              <SheetTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="md:hidden"
                  aria-label={tPublic("mobileMenuLabel")}
                >
                  <Menu className="size-5" aria-hidden="true" />
                </Button>
              </SheetTrigger>
              <SheetContent side="start" className="w-72 p-0">
                <SheetHeader className="border-b border-border px-4 py-4 text-start">
                  <SheetTitle className="flex items-center gap-2.5 text-base font-semibold">
                    <span className="flex size-8 items-center justify-center rounded-md bg-primary text-sm font-bold text-primary-foreground">
                      CF
                    </span>
                    <span>{tPublic("mobileMenuTitle")}</span>
                  </SheetTitle>
                </SheetHeader>
                <div className="flex flex-col gap-4 p-4">
                  <nav
                    aria-label={tPublic("mobileMenuTitle")}
                    className="flex flex-col gap-1"
                  >
                    {navLinks.map((item) => (
                      <Link
                        key={item.href}
                        href={item.href}
                        onClick={() => setMobileMenuOpen(false)}
                        className="rounded-md px-3 py-2.5 text-sm font-medium text-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
                      >
                        {item.label}
                      </Link>
                    ))}
                  </nav>

                  <div className="flex flex-col gap-2 border-t border-border pt-4">
                    <LocaleSwitcher className="w-full justify-center" />
                    <Button variant="outline" asChild className="w-full">
                      <Link href="/sign-in" onClick={() => setMobileMenuOpen(false)}>
                        {tPublic("signIn")}
                      </Link>
                    </Button>
                    {demoEnabled ? (
                      <DemoLaunchButton
                        role="OWNER"
                        label={tPublic("tryLiveDemo")}
                        className="w-full"
                        onLaunched={() => setMobileMenuOpen(false)}
                      />
                    ) : null}
                  </div>
                </div>
              </SheetContent>
            </Sheet>

            {/* Brand mark */}
            <Link
              href="/"
              className="flex items-center gap-2.5 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="flex size-8 items-center justify-center rounded-md bg-primary text-sm font-bold text-primary-foreground">
                CF
              </span>
              <span className="text-base font-semibold tracking-tight text-foreground">
                {tCommon("appName")}
              </span>
            </Link>
          </div>

          {/* Desktop anchor navigation */}
          <nav
            aria-label={tPublic("mobileMenuTitle")}
            className="hidden items-center gap-6 md:flex"
          >
            {navLinks.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
              >
                {item.label}
              </Link>
            ))}
          </nav>

          {/* Header actions */}
          <div className="flex items-center gap-2">
            <LocaleSwitcher className="hidden sm:inline-flex" />
            <Button variant="ghost" size="sm" asChild className="hidden sm:inline-flex">
              <Link href="/sign-in">{tPublic("signIn")}</Link>
            </Button>
            {demoEnabled ? (
              <DemoLaunchButton
                role="OWNER"
                size="sm"
                label={tPublic("tryLiveDemo")}
                showArrow={false}
              />
            ) : (
              <Button size="sm" asChild>
                <Link href="/sign-in">{tPublic("signIn")}</Link>
              </Button>
            )}
          </div>
        </div>
      </header>

      {/* Main content */}
      <main className="flex-1">{children}</main>

      {/* Structured bilingual footer */}
      <footer className="border-t border-border bg-card">
        <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
          <div className="grid gap-8 md:grid-cols-12">
            {/* Brand summary */}
            <div className="flex flex-col gap-3 md:col-span-5">
              <div className="flex items-center gap-2.5">
                <span className="flex size-8 items-center justify-center rounded-md bg-primary text-sm font-bold text-primary-foreground">
                  CF
                </span>
                <span className="text-base font-semibold text-foreground">
                  {tCommon("appName")}
                </span>
              </div>
              <p className="max-w-sm text-sm leading-[1.6] text-muted-foreground">
                {tPublic("footerTagline")}
              </p>
              <div className="pt-1">
                <StatusBadge tone="info" label={tPublic("footerLawBadge")} />
              </div>
            </div>

            {/* Product links */}
            <div className="flex flex-col gap-2.5 md:col-span-2">
              <h2 className="text-xs font-semibold tracking-wide text-foreground uppercase">
                {tPublic("footerProductHeading")}
              </h2>
              <ul className="flex flex-col gap-2 text-sm text-muted-foreground">
                <li>
                  <Link href="/#features" className="hover:text-foreground">
                    {tPublic("navFeatures")}
                  </Link>
                </li>
                <li>
                  <Link href="/#how-it-works" className="hover:text-foreground">
                    {tPublic("navHowItWorks")}
                  </Link>
                </li>
                <li>
                  <Link href="/sign-in" className="hover:text-foreground">
                    {tPublic("signIn")}
                  </Link>
                </li>
              </ul>
            </div>

            {/* Legal links */}
            <div className="flex flex-col gap-2.5 md:col-span-2">
              <h2 className="text-xs font-semibold tracking-wide text-foreground uppercase">
                {tPublic("footerLegalHeading")}
              </h2>
              <ul className="flex flex-col gap-2 text-sm text-muted-foreground">
                <li>
                  <Link href="/privacy" className="hover:text-foreground">
                    {tPublic("footerPrivacy")}
                  </Link>
                </li>
                <li>
                  <Link href="/terms" className="hover:text-foreground">
                    {tPublic("footerTerms")}
                  </Link>
                </li>
              </ul>
            </div>

            {/* Concierge contact */}
            <div className="flex flex-col gap-2.5 md:col-span-3">
              <h2 className="text-xs font-semibold tracking-wide text-foreground uppercase">
                {tPublic("footerContactHeading")}
              </h2>
              <p className="text-sm leading-[1.6] text-muted-foreground">
                {tPublic("footerConciergeNote")}
              </p>
              <a
                href={`mailto:${contactEmail}`}
                className="inline-flex items-center gap-2 text-sm font-medium text-primary hover:underline"
              >
                <Mail className="size-4 shrink-0" aria-hidden="true" />
                <BidiIsolate>{contactEmail}</BidiIsolate>
              </a>
            </div>
          </div>

          <div className="mt-10 flex flex-col items-start justify-between gap-3 border-t border-border pt-6 text-xs text-muted-foreground sm:flex-row sm:items-center">
            <p>{tPublic("footerCopyright", { year: currentYear })}</p>
            <div className="flex items-center gap-1.5">
              <ShieldCheck className="size-4 text-primary" aria-hidden="true" />
              <span>{tPublic("footerLawBadge")}</span>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
