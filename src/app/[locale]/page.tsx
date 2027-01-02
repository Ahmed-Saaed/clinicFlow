import type { Metadata } from "next";
import {
  ArrowRight,
  BarChart3,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Lock,
  Mail,
  MessageSquareText,
  Package,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { DemoLaunchButton } from "@/components/public/demo-launch-button";
import { PublicShell } from "@/components/public/public-shell";
import { BidiIsolate } from "@/components/shared/bidi-isolate";
import { CairoTime } from "@/components/shared/cairo-time";
import { DirectionalIcon } from "@/components/shared/directional-icon";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Link } from "@/i18n/navigation";
import { routing, type AppLocale } from "@/i18n/routing";
import {
  getDemoSandboxEnv,
  getPublicContactEmail,
  getPublicSiteUrl,
} from "@/server/lib/env";
import { buildPublicMetadata } from "@/server/lib/seo";

interface LandingPageProps {
  params: Promise<{ locale: string }>;
}

// Fixed UTC sample timestamps for the static Hero Desk Preview card (rendered in Africa/Cairo).
const PREVIEW_TIMES = {
  row1: "2027-01-10T08:00:00.000Z", // 10:00 AM Cairo
  row2: "2027-01-10T09:30:00.000Z", // 11:30 AM Cairo
  row3: "2027-01-10T12:00:00.000Z", // 2:00 PM Cairo
  row4: "2027-01-10T14:00:00.000Z", // 4:00 PM Cairo
} as const;

export async function generateMetadata({
  params,
}: LandingPageProps): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale: AppLocale = hasLocale(routing.locales, locale)
    ? locale
    : routing.defaultLocale;
  const tLanding = await getTranslations({
    locale: resolvedLocale,
    namespace: "landing",
  });

  return buildPublicMetadata({
    locale: resolvedLocale,
    pathname: "",
    title: tLanding("metaTitle"),
    description: tLanding("metaDescription"),
  });
}

/**
 * Public bilingual landing page (`/[locale]`) with zero database queries on SSR.
 *
 * Sections (Spec 0007 AC-1):
 * 1. Hero (one-click Owner & Desk demo launch + UI-composed live Desk preview card)
 * 2. Operational Value Pillars (Release 1 live modules + clearly badged Roadmap modules)
 * 3. How It Works (3 daily steps)
 * 4. Trust & Zero Clinical Data Guarantee (Egyptian Law No. 151 of 2020 readiness)
 * 5. Interactive Sandbox Callout
 * 6. Footer (rendered by `PublicShell`)
 */
export default async function LandingPage({ params }: LandingPageProps) {
  const { locale } = await params;
  const resolvedLocale: AppLocale = hasLocale(routing.locales, locale)
    ? locale
    : routing.defaultLocale;
  setRequestLocale(resolvedLocale);

  const tLanding = await getTranslations({
    locale: resolvedLocale,
    namespace: "landing",
  });
  const tPublic = await getTranslations({
    locale: resolvedLocale,
    namespace: "public",
  });

  const demoEnabled = getDemoSandboxEnv().enabled;
  const contactEmail = getPublicContactEmail();
  const siteUrl = getPublicSiteUrl();

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: "ClinicFlow",
    applicationCategory: "BusinessApplication",
    operatingSystem: "Web",
    inLanguage: [resolvedLocale === "ar" ? "ar-EG" : "en-US"],
    url: `${siteUrl}/${resolvedLocale}`,
    description: tLanding("metaDescription"),
    offers: {
      "@type": "Offer",
      priceCurrency: "EGP",
      availability: "https://schema.org/InStock",
    },
  };

  const previewRows = [
    {
      id: "row-1",
      time: PREVIEW_TIMES.row1,
      patient: tLanding("previewRow1Name"),
      phone: "+20 100 000 0101",
      doctor: tLanding("previewRow1Doctor"),
      tone: "success" as const,
      statusLabel: tLanding("previewRow1Status"),
    },
    {
      id: "row-2",
      time: PREVIEW_TIMES.row2,
      patient: tLanding("previewRow2Name"),
      phone: "+20 100 000 0102",
      doctor: tLanding("previewRow2Doctor"),
      tone: "info" as const,
      statusLabel: tLanding("previewRow2Status"),
    },
    {
      id: "row-3",
      time: PREVIEW_TIMES.row3,
      patient: tLanding("previewRow3Name"),
      phone: "+20 100 000 0103",
      doctor: tLanding("previewRow3Doctor"),
      tone: "destructive" as const,
      statusLabel: tLanding("previewRow3Status"),
    },
    {
      id: "row-4",
      time: PREVIEW_TIMES.row4,
      patient: tLanding("previewRow4Name"),
      phone: "+20 100 000 0104",
      doctor: tLanding("previewRow4Doctor"),
      tone: "neutral" as const,
      statusLabel: tLanding("previewRow4Status"),
    },
  ];

  const pillars = [
    {
      icon: CalendarClock,
      live: true,
      title: tLanding("pillar1Title"),
      body: tLanding("pillar1Body"),
    },
    {
      icon: BarChart3,
      live: true,
      title: tLanding("pillar2Title"),
      body: tLanding("pillar2Body"),
    },
    {
      icon: Package,
      live: false,
      title: tLanding("pillar3Title"),
      body: tLanding("pillar3Body"),
    },
    {
      icon: ClipboardCheck,
      live: false,
      title: tLanding("pillar4Title"),
      body: tLanding("pillar4Body"),
    },
  ];

  const steps = [
    {
      number: tLanding("step1Number"),
      title: tLanding("step1Title"),
      body: tLanding("step1Body"),
    },
    {
      number: tLanding("step2Number"),
      title: tLanding("step2Title"),
      body: tLanding("step2Body"),
    },
    {
      number: tLanding("step3Number"),
      title: tLanding("step3Title"),
      body: tLanding("step3Body"),
    },
  ];

  return (
    <PublicShell demoEnabled={demoEnabled} contactEmail={contactEmail}>
      {/* SoftwareApplication structured data for search engines */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />

      {/* Section 1: Hero */}
      <section className="border-b border-border bg-gradient-to-b from-accent/40 via-background to-background">
        <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 py-14 sm:px-6 lg:grid-cols-12 lg:py-20">
          {/* Hero copy and primary CTAs */}
          <div className="flex flex-col gap-6 lg:col-span-6">
            <div>
              <StatusBadge tone="info" label={tLanding("heroBadge")} />
            </div>

            <h1 className="text-3xl font-semibold leading-[1.3] tracking-tight text-foreground sm:text-4xl">
              {tLanding("heroHeadline")}
            </h1>

            <p className="max-w-xl text-base leading-[1.65] text-muted-foreground">
              {tLanding("heroSubheadline")}
            </p>

            {/* Primary CTA row */}
            <div className="flex flex-wrap items-center gap-3 pt-1">
              {demoEnabled ? (
                <>
                  <DemoLaunchButton
                    role="OWNER"
                    size="lg"
                    label={tLanding("ctaTryOwner")}
                  />
                  <DemoLaunchButton
                    role="DESK"
                    size="lg"
                    variant="outline"
                    label={tLanding("ctaTryDesk")}
                    showArrow={false}
                  />
                </>
              ) : (
                <>
                  <Button size="lg" asChild>
                    <a href={`mailto:${contactEmail}`}>
                      <Mail className="size-4" aria-hidden="true" />
                      <span>{tLanding("ctaConcierge")}</span>
                    </a>
                  </Button>
                  <Button size="lg" variant="outline" asChild>
                    <Link href="/sign-in">{tPublic("signIn")}</Link>
                  </Button>
                </>
              )}
            </div>

            {/* Trust highlights */}
            <ul className="flex flex-wrap gap-x-5 gap-y-2 pt-2 text-xs font-medium text-muted-foreground">
              <li className="flex items-center gap-1.5">
                <CheckCircle2 className="size-4 text-primary" aria-hidden="true" />
                <span>{tLanding("trustPointBilingual")}</span>
              </li>
              <li className="flex items-center gap-1.5">
                <CheckCircle2 className="size-4 text-primary" aria-hidden="true" />
                <span>{tLanding("trustPointCairo")}</span>
              </li>
              <li className="flex items-center gap-1.5">
                <CheckCircle2 className="size-4 text-primary" aria-hidden="true" />
                <span>{tLanding("trustPointZeroEmr")}</span>
              </li>
            </ul>
          </div>

          {/* UI-composed Live Desk Preview Card (zero stock images, zero DB calls) */}
          <div className="lg:col-span-6">
            <Card className="border-border bg-card shadow-sm">
              <CardHeader className="border-b border-border pb-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-primary">
                      {tLanding("previewBadge")}
                    </span>
                    <CardTitle className="text-base font-semibold">
                      {tLanding("previewClinicName")}
                    </CardTitle>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge
                      tone="success"
                      label={tLanding("previewStatConfirmed")}
                    />
                    <StatusBadge
                      tone="warning"
                      label={tLanding("previewStatAttention")}
                    />
                  </div>
                </div>
              </CardHeader>

              <CardContent className="flex flex-col gap-3 pt-4">
                <div className="flex flex-col divide-y divide-border rounded-md border border-border bg-background/60">
                  {previewRows.map((row) => (
                    <div
                      key={row.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 text-sm"
                    >
                      <div className="flex items-center gap-3">
                        <span className="w-16 shrink-0 text-xs font-semibold text-foreground">
                          <CairoTime
                            value={row.time}
                            mode="time"
                            locale={resolvedLocale}
                          />
                        </span>
                        <div className="flex flex-col">
                          <span className="font-medium text-foreground">
                            {row.patient}
                          </span>
                          <span className="text-xs text-muted-foreground">
                            {row.doctor} · <BidiIsolate>{row.phone}</BidiIsolate>
                          </span>
                        </div>
                      </div>
                      <StatusBadge tone={row.tone} label={row.statusLabel} />
                    </div>
                  ))}
                </div>

                {/* Mini Needs Attention callout */}
                <div className="flex items-start gap-2.5 rounded-md border border-border bg-accent/40 px-3.5 py-2.5 text-xs">
                  <MessageSquareText
                    className="mt-0.5 size-4 shrink-0 text-primary"
                    aria-hidden="true"
                  />
                  <div className="flex flex-col gap-0.5">
                    <span className="font-semibold text-foreground">
                      {tLanding("previewAttentionLabel")}
                    </span>
                    <span className="text-muted-foreground">
                      {tLanding("previewAttentionText")}
                    </span>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      </section>

      {/* Section 2: Operational Value Pillars */}
      <section id="features" className="scroll-mt-20 border-b border-border">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <div className="flex max-w-2xl flex-col gap-2">
            <span className="text-xs font-semibold tracking-wide text-primary uppercase">
              {tLanding("pillarsEyebrow")}
            </span>
            <h2 className="text-2xl font-semibold leading-[1.35] text-foreground">
              {tLanding("pillarsHeading")}
            </h2>
            <p className="text-sm leading-[1.6] text-muted-foreground">
              {tLanding("pillarsSubheading")}
            </p>
          </div>

          <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {pillars.map((pillar) => {
              const Icon = pillar.icon;
              return (
                <Card key={pillar.title} className="flex flex-col justify-between">
                  <CardHeader className="gap-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex size-10 items-center justify-center rounded-md bg-accent text-accent-foreground">
                        <Icon className="size-5" aria-hidden="true" />
                      </span>
                      <StatusBadge
                        tone={pillar.live ? "success" : "neutral"}
                        label={
                          pillar.live ? tLanding("badgeLive") : tLanding("badgeRoadmap")
                        }
                      />
                    </div>
                    <CardTitle className="text-base font-semibold leading-[1.45]">
                      {pillar.title}
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <CardDescription className="text-sm leading-[1.6] text-muted-foreground">
                      {pillar.body}
                    </CardDescription>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </div>
      </section>

      {/* Section 3: How It Works (3 steps) */}
      <section
        id="how-it-works"
        className="scroll-mt-20 border-b border-border bg-card/50"
      >
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <div className="flex max-w-2xl flex-col gap-2">
            <span className="text-xs font-semibold tracking-wide text-primary uppercase">
              {tLanding("howEyebrow")}
            </span>
            <h2 className="text-2xl font-semibold leading-[1.35] text-foreground">
              {tLanding("howHeading")}
            </h2>
          </div>

          <ol className="mt-8 grid gap-6 md:grid-cols-3">
            {steps.map((step) => (
              <li
                key={step.number}
                className="flex flex-col gap-3 rounded-lg border border-border bg-card p-6"
              >
                <span className="inline-flex size-9 items-center justify-center rounded-md bg-primary/10 text-sm font-bold text-primary tabular-nums">
                  {step.number}
                </span>
                <h3 className="text-base font-semibold leading-[1.45] text-foreground">
                  {step.title}
                </h3>
                <p className="text-sm leading-[1.6] text-muted-foreground">
                  {step.body}
                </p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* Section 4: Trust & Zero Clinical Data Guarantee */}
      <section id="privacy-trust" className="scroll-mt-20 border-b border-border">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <div className="rounded-lg border border-primary/20 bg-accent/30 p-6 sm:p-10">
            <div className="grid gap-8 lg:grid-cols-12">
              <div className="flex flex-col gap-4 lg:col-span-5">
                <div className="flex items-center gap-2 text-xs font-semibold tracking-wide text-primary uppercase">
                  <ShieldCheck className="size-4" aria-hidden="true" />
                  <span>{tLanding("trustEyebrow")}</span>
                </div>
                <h2 className="text-2xl font-semibold leading-[1.35] text-foreground">
                  {tLanding("trustHeading")}
                </h2>
                <p className="text-sm leading-[1.65] text-muted-foreground">
                  {tLanding("trustBody")}
                </p>
                <div className="flex flex-wrap gap-3 pt-1">
                  <Button variant="outline" size="sm" asChild>
                    <Link href="/privacy">
                      <span>{tLanding("trustReadPrivacy")}</span>
                      <DirectionalIcon
                        icon={ArrowRight}
                        className="size-3.5"
                        data-icon="inline-end"
                      />
                    </Link>
                  </Button>
                  <Button variant="ghost" size="sm" asChild>
                    <Link href="/terms">{tLanding("trustReadTerms")}</Link>
                  </Button>
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-3 lg:col-span-7 lg:grid-cols-1">
                {[
                  {
                    title: tLanding("trustItem1Title"),
                    body: tLanding("trustItem1Body"),
                  },
                  {
                    title: tLanding("trustItem2Title"),
                    body: tLanding("trustItem2Body"),
                  },
                  {
                    title: tLanding("trustItem3Title"),
                    body: tLanding("trustItem3Body"),
                  },
                ].map((item) => (
                  <div
                    key={item.title}
                    className="flex items-start gap-3 rounded-md border border-border bg-card p-4"
                  >
                    <Lock
                      className="mt-0.5 size-4 shrink-0 text-primary"
                      aria-hidden="true"
                    />
                    <div className="flex flex-col gap-1">
                      <h3 className="text-sm font-semibold text-foreground">
                        {item.title}
                      </h3>
                      <p className="text-xs leading-[1.6] text-muted-foreground">
                        {item.body}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Section 5: Interactive Sandbox Callout */}
      <section id="sandbox" className="scroll-mt-20">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <Card className="border-primary/25 bg-card">
            <CardContent className="flex flex-col items-start justify-between gap-6 p-6 sm:p-10 lg:flex-row lg:items-center">
              <div className="flex max-w-2xl flex-col gap-3">
                <div className="flex items-center gap-2 text-xs font-semibold tracking-wide text-primary uppercase">
                  <Sparkles className="size-4" aria-hidden="true" />
                  <span>{tLanding("sandboxEyebrow")}</span>
                </div>
                <h2 className="text-2xl font-semibold leading-[1.35] text-foreground">
                  {demoEnabled
                    ? tLanding("sandboxHeading")
                    : tLanding("sandboxDisabledHeading")}
                </h2>
                <p className="text-sm leading-[1.65] text-muted-foreground">
                  {demoEnabled
                    ? tLanding("sandboxBody")
                    : tLanding("sandboxDisabledBody")}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                {demoEnabled ? (
                  <>
                    <DemoLaunchButton
                      role="OWNER"
                      size="lg"
                      label={tLanding("ctaTryOwner")}
                    />
                    <DemoLaunchButton
                      role="DESK"
                      size="lg"
                      variant="outline"
                      label={tLanding("ctaTryDesk")}
                      showArrow={false}
                    />
                  </>
                ) : (
                  <Button size="lg" asChild>
                    <a href={`mailto:${contactEmail}`}>
                      <Mail className="size-4" aria-hidden="true" />
                      <span>{tLanding("ctaConcierge")}</span>
                    </a>
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      </section>
    </PublicShell>
  );
}
