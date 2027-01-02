import { ShieldAlert } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { ApprovalsWorkspaceClient } from "@/components/approvals/approvals-workspace-client";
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

interface ApprovalsPageProps {
  searchParams: Promise<{ tab?: string }>;
}

/**
 * `/[locale]/approvals`
 * Bilingual Insurance Pre-Approvals, Overdue Chase List, Daily Insurer Summary,
 * and Insurer Directory workspace gated on `approvals.read`.
 */
export default async function ApprovalsPage({ searchParams }: ApprovalsPageProps) {
  const ctx = await getOptionalAuthContext();
  const tApprovals = await getTranslations("approvals");
  const tWorkspace = await getTranslations("workspace");

  if (!ctx || !hasPermission(ctx, "approvals.read")) {
    return (
      <Card className="mx-auto max-w-lg">
        <CardHeader>
          <div className="flex items-center gap-2 text-destructive">
            <ShieldAlert className="size-5" aria-hidden="true" />
            <CardTitle>{tWorkspace("accessRestrictedTitle")}</CardTitle>
          </div>
          <CardDescription>{tApprovals("accessRestrictedDescription")}</CardDescription>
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
  const initialTab = rawTab === "requests" || rawTab === "insurers" ? rawTab : "chase";

  return (
    <ApprovalsWorkspaceClient
      initialTab={initialTab}
      canWrite={hasPermission(ctx, "approvals.write")}
      canChase={hasPermission(ctx, "approvals.chase")}
      canManageInsurers={hasPermission(ctx, "insurers.manage")}
      canReadPatients={hasPermission(ctx, "patients.read")}
    />
  );
}
