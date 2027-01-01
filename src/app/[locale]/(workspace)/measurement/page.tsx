import { getTranslations, setRequestLocale } from "next-intl/server";
import { MeasurementWorkspace } from "@/components/measurement/measurement-workspace";
import { ErrorState } from "@/components/shared/error-state";
import { redirect } from "@/i18n/navigation";
import { hasPermission } from "@/server/auth/permissions";
import { getOptionalAuthContext } from "@/server/auth/session";
import { getTenantDb } from "@/server/db/tenant";
import {
  addDaysToCairoDateString,
  CLINIC_TIMEZONE,
  getTodayCairoDateString,
} from "@/server/lib/time";
import {
  canExportMessageLog,
  getMeasurementSummary,
  listMeasurementMessageLog,
} from "@/server/services/measurement.service";

export const dynamic = "force-dynamic";

interface MeasurementPageProps {
  params: Promise<{ locale: string }>;
}

/**
 * Authenticated Reminder Measurement & Message Log screen
 * (`/[locale]/measurement`).
 */
export default async function MeasurementPage({ params }: MeasurementPageProps) {
  const { locale } = await params;
  setRequestLocale(locale);

  const ctx = await getOptionalAuthContext();
  if (!ctx) {
    redirect({ href: "/sign-in", locale });
    return null;
  }

  const t = await getTranslations("measurement");
  if (!hasPermission(ctx, "appointments.reminders.read")) {
    return (
      <ErrorState
        title={t("restrictedTitle")}
        description={t("restrictedDescription")}
      />
    );
  }

  const timeZone = ctx.activeClinic.timezone || CLINIC_TIMEZONE;
  const todayCairo = getTodayCairoDateString(undefined, timeZone);
  const last7FromCairo = addDaysToCairoDateString(todayCairo, -6);
  const last30FromCairo = addDaysToCairoDateString(todayCairo, -29);

  const db = getTenantDb(ctx);
  const [initialSummary, initialLog, doctors] = await Promise.all([
    getMeasurementSummary(ctx, {
      from: last7FromCairo,
      to: todayCairo,
    }),
    listMeasurementMessageLog(ctx, {
      from: last7FromCairo,
      to: todayCairo,
      page: 1,
      pageSize: 25,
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
    <MeasurementWorkspace
      clinicName={ctx.activeClinic.name}
      todayCairo={todayCairo}
      last7FromCairo={last7FromCairo}
      last30FromCairo={last30FromCairo}
      initialSummary={initialSummary}
      initialLog={initialLog}
      doctors={doctors}
      canExport={canExportMessageLog(ctx)}
    />
  );
}
