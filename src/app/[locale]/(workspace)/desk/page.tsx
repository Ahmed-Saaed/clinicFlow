import { ArrowRight, Clock, Coins, Globe, Settings } from "lucide-react";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { BidiIsolate } from "@/components/shared/bidi-isolate";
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
import { Link, redirect } from "@/i18n/navigation";
import { hasPermission } from "@/server/auth/permissions";
import { getOptionalAuthContext } from "@/server/auth/session";

export const dynamic = "force-dynamic";

interface DeskPageProps {
  params: Promise<{ locale: string }>;
}

/**
 * Authenticated Reception Desk landing route (`/[locale]/desk`).
 *
 * Confirms the verified clinic workspace, role, and operational defaults.
 * Features 6, 7, and 8 will populate this screen with live daily appointments
 * and WhatsApp reminder statuses.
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
  const tWorkspace = await getTranslations("workspace");
  const canOpenSettings =
    hasPermission(ctx, "clinic.settings.write") || hasPermission(ctx, "staff.read");

  const roleLabel = tWorkspace(`roles.${ctx.role}`);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h2 className="text-2xl font-semibold leading-[1.35] text-foreground">
            {tDesk("pageTitle")}
          </h2>
          <p className="text-sm leading-[1.6] text-muted-foreground">
            {tDesk("pageDescription", { clinicName: ctx.activeClinic.name })}
          </p>
        </div>
        <StatusBadge tone="success" label={tDesk("workspaceStatusTitle")} />
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
            <CardDescription className="text-xs font-medium">
              {tDesk("timezoneLabel")}
            </CardDescription>
            <Globe className="size-4 text-primary" aria-hidden="true" />
          </CardHeader>
          <CardContent>
            <p className="text-base font-semibold text-foreground">
              <BidiIsolate>{ctx.activeClinic.timezone}</BidiIsolate>
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
            <CardDescription className="text-xs font-medium">
              {tDesk("reminderHourLabel")}
            </CardDescription>
            <Clock className="size-4 text-primary" aria-hidden="true" />
          </CardHeader>
          <CardContent>
            <p className="text-base font-semibold tabular-nums text-foreground">
              {tDesk("reminderHourValue", {
                hour: ctx.activeClinic.reminderSendHour,
              })}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
            <CardDescription className="text-xs font-medium">
              {tDesk("currencyLabel")}
            </CardDescription>
            <Coins className="size-4 text-primary" aria-hidden="true" />
          </CardHeader>
          <CardContent>
            <p className="text-base font-semibold text-foreground">
              <BidiIsolate>{ctx.activeClinic.defaultCurrency}</BidiIsolate>
            </p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="gap-1.5">
          <CardTitle className="text-lg font-semibold leading-[1.4]">
            {tDesk("nextStepTitle")}
          </CardTitle>
          <CardDescription className="text-sm leading-[1.6]">
            {tDesk("workspaceStatusDescription", {
              name: ctx.user.displayName,
              role: roleLabel,
              clinicName: ctx.activeClinic.name,
            })}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <p className="text-sm leading-[1.6] text-muted-foreground">
            {tDesk("nextStepDescription")}
          </p>
          {canOpenSettings ? (
            <div>
              <Button variant="outline" asChild>
                <Link href="/settings">
                  <Settings data-icon="inline-start" aria-hidden="true" />
                  {tDesk("openSettingsButton")}
                  <DirectionalIcon icon={ArrowRight} data-icon="inline-end" />
                </Link>
              </Button>
            </div>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
