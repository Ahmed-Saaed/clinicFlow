import { getTranslations, setRequestLocale } from "next-intl/server";
import { DeskWorkspace } from "@/components/desk/desk-workspace";
import { ErrorState } from "@/components/shared/error-state";
import { redirect } from "@/i18n/navigation";
import { hasPermission } from "@/server/auth/permissions";
import { getOptionalAuthContext } from "@/server/auth/session";
import { getTenantDb } from "@/server/db/tenant";
import { getDeskView } from "@/server/services/desk.service";

export const dynamic = "force-dynamic";

interface DeskPageProps {
  params: Promise<{ locale: string }>;
}

/**
 * Authenticated live Reception Desk screen (`/[locale]/desk`).
 *
 * Preloads today's Cairo appointments, KPI summary, and open needs-attention
 * queue on the server so first paint is immediate, then hands off live 5-second
 * visibility-aware polling to `DeskWorkspace`.
 */
export default async function DeskPage({ params }: DeskPageProps) {
  const { locale } = await params;
  setRequestLocale(locale);

  const ctx = await getOptionalAuthContext();
  if (!ctx) {
    redirect({ href: "/sign-in", locale });
    return null;
  }

  const tDesk = await getTranslations("desk");
  const canReadDesk =
    hasPermission(ctx, "appointments.read") &&
    hasPermission(ctx, "appointments.reminders.read");

  if (!canReadDesk) {
    return (
      <ErrorState
        title={tDesk("restrictedTitle")}
        description={tDesk("restrictedDescription")}
      />
    );
  }

  const db = getTenantDb(ctx);
  const [initialData, doctors] = await Promise.all([
    getDeskView(ctx, {
      day: "today",
      page: 1,
      pageSize: 50,
    }),
    db.doctor.findMany({
      where: { active: true },
      orderBy: [{ displayName: "asc" }],
      select: {
        id: true,
        displayName: true,
      },
    }),
  ]);

  return (
    <DeskWorkspace
      clinicName={ctx.activeClinic.name}
      initialData={initialData}
      doctors={doctors}
      canWrite={hasPermission(ctx, "appointments.write")}
      canSendReminder={hasPermission(ctx, "appointments.reminders.send")}
    />
  );
}
