import { ShieldAlert } from "lucide-react";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { AppointmentsWorkspace } from "@/components/appointments/appointments-workspace";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { redirect } from "@/i18n/navigation";
import { hasPermission } from "@/server/auth/permissions";
import { getOptionalAuthContext } from "@/server/auth/session";
import {
  CLINIC_TIMEZONE,
  addDaysToCairoDateString,
  getTodayCairoDateString,
} from "@/server/lib/time";
import { listAppointments, listDoctors } from "@/server/services/appointment.service";

export const dynamic = "force-dynamic";

interface AppointmentsPageProps {
  params: Promise<{ locale: string }>;
}

/**
 * Authenticated clinic Appointments page (`/[locale]/appointments`).
 * Loads initial upcoming appointments and active doctors on the server using
 * the authenticated clinic membership, then renders the interactive workspace.
 */
export default async function AppointmentsPage({ params }: AppointmentsPageProps) {
  const { locale } = await params;
  setRequestLocale(locale);

  const ctx = await getOptionalAuthContext();
  if (!ctx) {
    redirect({ href: "/sign-in", locale });
    return null;
  }

  const t = await getTranslations("appointments");

  if (!hasPermission(ctx, "appointments.read")) {
    return (
      <Card className="mx-auto max-w-lg">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <ShieldAlert className="size-5 text-destructive" aria-hidden="true" />
            <span>{t("accessRestrictedTitle")}</span>
          </CardTitle>
          <CardDescription>{t("accessRestrictedDescription")}</CardDescription>
        </CardHeader>
        <CardContent />
      </Card>
    );
  }

  const timeZone = ctx.activeClinic.timezone || CLINIC_TIMEZONE;
  const todayCairo = getTodayCairoDateString(undefined, timeZone);
  const tomorrowCairo = addDaysToCairoDateString(todayCairo, 1);

  const [initialData, initialDoctors] = await Promise.all([
    listAppointments(ctx, { dateFrom: todayCairo, limit: 50 }),
    listDoctors(ctx),
  ]);

  return (
    <AppointmentsWorkspace
      initialData={initialData}
      initialDoctors={initialDoctors}
      todayCairo={todayCairo}
      tomorrowCairo={tomorrowCairo}
      canWrite={hasPermission(ctx, "appointments.write")}
    />
  );
}
