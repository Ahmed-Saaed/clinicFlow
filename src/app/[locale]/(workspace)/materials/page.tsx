import { ShieldAlert } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { MaterialsWorkspaceClient } from "@/components/materials/materials-workspace-client";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Link } from "@/i18n/navigation";
import { hasPermission } from "@/server/auth/permissions";
import { getOptionalAuthContext } from "@/server/auth/session";

export const dynamic = "force-dynamic";

interface MaterialsPageProps {
  searchParams: Promise<{ tab?: string }>;
}

/**
 * `/[locale]/materials`
 * Bilingual Materials, Suppliers, Stock Movement Ledger, and Low-Stock Alerts
 * workspace gated on `materials.read`.
 */
export default async function MaterialsPage({ searchParams }: MaterialsPageProps) {
  const ctx = await getOptionalAuthContext();
  const tMaterials = await getTranslations("materials");
  const tWorkspace = await getTranslations("workspace");

  if (!ctx || !hasPermission(ctx, "materials.read")) {
    return (
      <Card className="mx-auto max-w-lg">
        <CardHeader>
          <div className="flex items-center gap-2 text-destructive">
            <ShieldAlert className="size-5" aria-hidden="true" />
            <CardTitle>{tWorkspace("accessRestrictedTitle")}</CardTitle>
          </div>
          <CardDescription>{tMaterials("accessRestrictedDescription")}</CardDescription>
        </CardHeader>
        <CardContent>
          <Button asChild variant="outline">
            <Link href="/desk">{tWorkspace("backToDesk")}</Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  const resolvedSearchParams = await searchParams;
  const rawTab = resolvedSearchParams.tab;
  const initialTab =
    rawTab === "suppliers" || rawTab === "alerts" ? rawTab : "catalogue";

  return (
    <MaterialsWorkspaceClient
      initialTab={initialTab}
      canWrite={hasPermission(ctx, "materials.write")}
      canReadPrices={hasPermission(ctx, "materials.price.read")}
      canWritePrices={hasPermission(ctx, "materials.price.write")}
      canManagePriceAlerts={hasPermission(ctx, "materials.alerts.manage")}
      canAcknowledge={
        hasPermission(ctx, "materials.alerts.manage") ||
        hasPermission(ctx, "notifications.manage")
      }
      canReadNotifications={hasPermission(ctx, "notifications.read")}
      initialDefaultThreshold={ctx.activeClinic.defaultLowStockThreshold}
      initialAllowNegativeStock={ctx.activeClinic.allowNegativeStock}
      defaultCurrency={ctx.activeClinic.defaultCurrency}
    />
  );
}
