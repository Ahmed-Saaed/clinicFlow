import { setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { DesignSystemShowcase } from "@/components/design-system/design-system-showcase";

interface DesignSystemPageProps {
  params: Promise<{ locale: string }>;
}

/**
 * Development-only design system showcase (`/[locale]/design-system`).
 *
 * Strictly returns HTTP 404 via `notFound()` in production builds so internal
 * UI reference samples are never exposed to live clinic users.
 */
export default async function DesignSystemPage({ params }: DesignSystemPageProps) {
  if (process.env.NODE_ENV === "production") {
    notFound();
  }

  const { locale } = await params;
  setRequestLocale(locale);

  return <DesignSystemShowcase />;
}
