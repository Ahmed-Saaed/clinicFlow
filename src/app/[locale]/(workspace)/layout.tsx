import type { Metadata } from "next";
import type { ReactNode } from "react";
import { setRequestLocale } from "next-intl/server";
import { WorkspaceShell } from "@/components/workspace/workspace-shell";
import { redirect } from "@/i18n/navigation";
import { getOptionalAuthContext } from "@/server/auth/session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  robots: {
    index: false,
    follow: false,
  },
};

interface WorkspaceLayoutProps {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}

/**
 * Protected workspace layout (`/[locale]/(workspace)/*`).
 *
 * Verifies the PostgreSQL session, `User.status === "ACTIVE"`, and an active
 * `ClinicMembership` on the server before rendering any clinic screen.
 */
export default async function WorkspaceLayout({
  children,
  params,
}: WorkspaceLayoutProps) {
  const { locale } = await params;
  setRequestLocale(locale);

  const ctx = await getOptionalAuthContext();
  if (!ctx) {
    redirect({ href: "/sign-in", locale });
    return null;
  }

  return (
    <WorkspaceShell
      user={{
        id: ctx.user.id,
        email: ctx.user.email,
        displayName: ctx.user.displayName,
      }}
      activeClinic={{
        id: ctx.activeClinic.id,
        name: ctx.activeClinic.name,
        isDemo: ctx.activeClinic.isDemo,
      }}
      role={ctx.role}
      effectivePermissions={Array.from(ctx.effectivePermissions)}
      availableClinics={ctx.availableClinics}
    >
      {children}
    </WorkspaceShell>
  );
}
