import type { Metadata } from "next";
import { ArrowLeft, Mail } from "lucide-react";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { PublicShell } from "@/components/public/public-shell";
import { BidiIsolate } from "@/components/shared/bidi-isolate";
import { DirectionalIcon } from "@/components/shared/directional-icon";
import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { routing, type AppLocale } from "@/i18n/routing";
import { getDemoSandboxEnv, getPublicContactEmail } from "@/server/lib/env";
import { buildPublicMetadata } from "@/server/lib/seo";

interface TermsPageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({ params }: TermsPageProps): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale: AppLocale = hasLocale(routing.locales, locale)
    ? locale
    : routing.defaultLocale;
  const tLegal = await getTranslations({
    locale: resolvedLocale,
    namespace: "legal",
  });

  return buildPublicMetadata({
    locale: resolvedLocale,
    pathname: "/terms",
    title: tLegal("termsMetaTitle"),
    description: tLegal("termsMetaDescription"),
  });
}

/**
 * Bilingual Terms of Service page (`/[locale]/terms`) covering operational
 * scope, concierge onboarding, Law 151 responsibilities, and sandbox disclaimers.
 */
export default async function TermsPage({ params }: TermsPageProps) {
  const { locale } = await params;
  const resolvedLocale: AppLocale = hasLocale(routing.locales, locale)
    ? locale
    : routing.defaultLocale;
  setRequestLocale(resolvedLocale);

  const tLegal = await getTranslations({
    locale: resolvedLocale,
    namespace: "legal",
  });

  const demoEnabled = getDemoSandboxEnv().enabled;
  const contactEmail = getPublicContactEmail();

  const sections = [
    {
      title: tLegal("termsSection1Title"),
      body: tLegal("termsSection1Body"),
    },
    {
      title: tLegal("termsSection2Title"),
      body: tLegal("termsSection2Body"),
    },
    {
      title: tLegal("termsSection3Title"),
      body: tLegal("termsSection3Body"),
    },
    {
      title: tLegal("termsSection4Title"),
      body: tLegal("termsSection4Body"),
    },
  ];

  return (
    <PublicShell demoEnabled={demoEnabled} contactEmail={contactEmail}>
      <article className="mx-auto max-w-3xl px-4 py-12 sm:px-6 sm:py-16">
        <div className="mb-6">
          <Button variant="ghost" size="sm" asChild>
            <Link href="/">
              <DirectionalIcon
                icon={ArrowLeft}
                className="size-4"
                data-icon="inline-start"
              />
              <span>{tLegal("backToHome")}</span>
            </Link>
          </Button>
        </div>

        <header className="flex flex-col gap-3 border-b border-border pb-6">
          <span className="text-xs font-medium text-muted-foreground">
            {tLegal("lastUpdated")}
          </span>
          <h1 className="text-2xl font-semibold leading-[1.35] text-foreground sm:text-3xl">
            {tLegal("termsTitle")}
          </h1>
          <p className="text-base leading-[1.65] text-muted-foreground">
            {tLegal("termsLead")}
          </p>
        </header>

        <div className="mt-8 flex flex-col gap-8">
          {sections.map((section) => (
            <section key={section.title} className="flex flex-col gap-2">
              <h2 className="text-lg font-semibold leading-[1.4] text-foreground">
                {section.title}
              </h2>
              <p className="text-sm leading-[1.7] text-muted-foreground">
                {section.body}
              </p>
            </section>
          ))}

          <section className="flex flex-col gap-2 rounded-lg border border-border bg-card p-5">
            <h2 className="text-lg font-semibold leading-[1.4] text-foreground">
              {tLegal("termsSection5Title")}
            </h2>
            <p className="text-sm leading-[1.7] text-muted-foreground">
              {tLegal("termsSection5Body")}
            </p>
            <div className="pt-1">
              <a
                href={`mailto:${contactEmail}`}
                className="inline-flex items-center gap-2 text-sm font-medium text-primary hover:underline"
              >
                <Mail className="size-4 shrink-0" aria-hidden="true" />
                <BidiIsolate>{contactEmail}</BidiIsolate>
              </a>
            </div>
          </section>
        </div>
      </article>
    </PublicShell>
  );
}
