import { ShieldAlert } from "lucide-react";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { ClinicSettingsForm } from "@/components/workspace/clinic-settings-form";
import { StaffManagementPanel } from "@/components/workspace/staff-management-panel";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Link, redirect } from "@/i18n/navigation";
import { hasPermission } from "@/server/auth/permissions";
import { getOptionalAuthContext } from "@/server/auth/session";
import { listClinicStaff } from "@/server/services/workspace.service";

export const dynamic = "force-dynamic";

interface SettingsPageProps {
  params: Promise<{ locale: string }>;
}

/**
 * Clinic Settings and Staff Management route (`/[locale]/settings`).
 *
 * Server-enforced authorization: staff without `clinic.settings.write` or
 * `staff.read` (such as default `DESK` accounts) see an Access Restricted
 * screen with zero settings or staff data leaked.
 */
export default async function SettingsPage({ params }: SettingsPageProps) {
  const { locale } = await params;
  setRequestLocale(locale);

  const ctx = await getOptionalAuthContext();
  if (!ctx) {
    redirect({ href: "/sign-in", locale });
    return null;
  }

  const canWriteSettings = hasPermission(ctx, "clinic.settings.write");
  const canReadSettings =
    canWriteSettings || hasPermission(ctx, "clinic.settings.read");
  const canReadStaff = hasPermission(ctx, "staff.read");
  const canManageStaff = hasPermission(ctx, "staff.manage");

  if (!canReadSettings && !canReadStaff) {
    const tWorkspace = await getTranslations("workspace");

    return (
      <Card className="max-w-xl">
        <CardHeader className="gap-2">
          <div className="flex size-10 items-center justify-center rounded-md bg-destructive/10 text-destructive">
            <ShieldAlert className="size-5" aria-hidden="true" />
          </div>
          <CardTitle className="text-lg font-semibold leading-[1.4]">
            {tWorkspace("accessRestrictedTitle")}
          </CardTitle>
          <CardDescription className="text-sm leading-[1.6]">
            {tWorkspace("accessRestrictedDescription")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button variant="outline" asChild>
            <Link href="/desk">{tWorkspace("backToDesk")}</Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  const tSettings = await getTranslations("settings");

  const staffPage = canReadStaff
    ? await listClinicStaff(ctx, { limit: 20, includeInactive: true })
    : null;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h2 className="text-2xl font-semibold leading-[1.35] text-foreground">
          {tSettings("pageTitle")}
        </h2>
        <p className="text-sm leading-[1.6] text-muted-foreground">
          {tSettings("pageDescription", { clinicName: ctx.activeClinic.name })}
        </p>
      </div>

      {canReadSettings ? (
        <ClinicSettingsForm
          initialSettings={{
            name: ctx.activeClinic.name,
            defaultLocale: ctx.activeClinic.defaultLocale,
            reminderSendHour: ctx.activeClinic.reminderSendHour,
            allowNegativeStock: ctx.activeClinic.allowNegativeStock,
            defaultLowStockThreshold: ctx.activeClinic.defaultLowStockThreshold,
          }}
          canEdit={canWriteSettings}
        />
      ) : null}

      {staffPage ? (
        <StaffManagementPanel
          initialStaff={staffPage.items}
          initialNextCursor={staffPage.nextCursor}
          currentUserId={ctx.userId}
          canManage={canManageStaff}
        />
      ) : null}
    </div>
  );
}
