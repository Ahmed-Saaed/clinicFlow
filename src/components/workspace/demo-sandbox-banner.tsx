"use client";

import { useState } from "react";
import { LogOut, RotateCcw, Sparkles } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { DirectionalIcon } from "@/components/shared/directional-icon";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { usePathname, useRouter } from "@/i18n/navigation";
import { authClient } from "@/server/auth/client";
import type { ClinicRole } from "@/server/db/tenant";

interface DemoSandboxBannerProps {
  currentRole: ClinicRole;
}

/**
 * Persistent calm sandbox banner rendered inside `WorkspaceShell` whenever
 * `activeClinic.isDemo === true`.
 *
 * Exposes one-click Owner / Desk role switching (`POST /api/demo/switch-role`),
 * atomic demo data reset (`POST /api/demo/reset`), and Exit Demo (sign out to
 * the public landing page `/[locale]`).
 */
export function DemoSandboxBanner({ currentRole }: DemoSandboxBannerProps) {
  const tDemo = useTranslations("demo");
  const pathname = usePathname();
  const router = useRouter();

  const [switchingTo, setSwitchingTo] = useState<"OWNER" | "DESK" | null>(null);
  const [isResetting, setIsResetting] = useState(false);
  const [isExiting, setIsExiting] = useState(false);

  const isBusy = switchingTo !== null || isResetting || isExiting;

  async function handleSwitchRole(targetRole: "OWNER" | "DESK") {
    if (isBusy || currentRole === targetRole) {
      return;
    }

    setSwitchingTo(targetRole);
    try {
      const response = await fetch("/api/demo/switch-role", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          role: targetRole,
          currentPath: pathname,
        }),
      });

      if (!response.ok) {
        toast.error(tDemo("toastActionError"));
        return;
      }

      const payload = (await response.json()) as {
        role: "OWNER" | "DESK";
        redirectTo: string;
      };

      toast.success(
        payload.role === "OWNER"
          ? tDemo("toastSwitchedToOwner")
          : tDemo("toastSwitchedToDesk")
      );

      if (payload.redirectTo && payload.redirectTo !== pathname) {
        router.replace(payload.redirectTo);
      }
      router.refresh();
    } catch {
      toast.error(tDemo("toastActionError"));
    } finally {
      setSwitchingTo(null);
    }
  }

  async function handleResetDemo() {
    if (isBusy) {
      return;
    }

    setIsResetting(true);
    try {
      const response = await fetch("/api/demo/reset", {
        method: "POST",
      });

      if (response.status === 429) {
        toast.error(tDemo("toastResetRateLimited"));
        return;
      }

      if (!response.ok) {
        toast.error(tDemo("toastActionError"));
        return;
      }

      toast.success(tDemo("toastResetSuccess"));
      router.refresh();
    } catch {
      toast.error(tDemo("toastActionError"));
    } finally {
      setIsResetting(false);
    }
  }

  async function handleExitDemo() {
    if (isBusy) {
      return;
    }

    setIsExiting(true);
    try {
      await authClient.signOut();
      router.replace("/");
      router.refresh();
    } catch {
      toast.error(tDemo("toastActionError"));
      setIsExiting(false);
    }
  }

  return (
    <section
      aria-label={tDemo("bannerBadge")}
      data-testid="demo-sandbox-banner"
      className="mb-6 rounded-lg border border-primary/25 bg-accent/45 px-4 py-3 text-foreground"
    >
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        {/* Sandbox notice */}
        <div className="flex flex-wrap items-center gap-2.5 text-sm">
          <span className="inline-flex items-center gap-1.5 font-semibold text-primary">
            <Sparkles className="size-4 shrink-0" aria-hidden="true" />
            <span>{tDemo("bannerBadge")}</span>
          </span>
          <StatusBadge
            tone="info"
            label={currentRole === "OWNER" ? tDemo("roleOwner") : tDemo("roleDesk")}
          />
          <span className="text-xs leading-[1.5] text-muted-foreground">
            {tDemo("bannerDescription")}
          </span>
        </div>

        {/* Role switcher + Reset + Exit */}
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label={tDemo("roleLabel")}
            className="inline-flex items-center rounded-md border border-border bg-card p-0.5"
          >
            <Button
              type="button"
              size="sm"
              variant={currentRole === "OWNER" ? "default" : "ghost"}
              disabled={isBusy}
              aria-pressed={currentRole === "OWNER"}
              onClick={() => handleSwitchRole("OWNER")}
              data-testid="demo-switch-owner"
              className="h-7 px-2.5 text-xs"
            >
              {switchingTo === "OWNER" ? <Spinner className="size-3.5" /> : null}
              <span>{tDemo("roleOwner")}</span>
            </Button>
            <Button
              type="button"
              size="sm"
              variant={currentRole === "DESK" ? "default" : "ghost"}
              disabled={isBusy}
              aria-pressed={currentRole === "DESK"}
              onClick={() => handleSwitchRole("DESK")}
              data-testid="demo-switch-desk"
              className="h-7 px-2.5 text-xs"
            >
              {switchingTo === "DESK" ? <Spinner className="size-3.5" /> : null}
              <span>{tDemo("roleDesk")}</span>
            </Button>
          </div>

          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={isBusy}
            onClick={handleResetDemo}
            data-testid="demo-reset-button"
            className="h-8 text-xs"
          >
            {isResetting ? (
              <Spinner className="size-3.5" />
            ) : (
              <RotateCcw className="size-3.5" aria-hidden="true" />
            )}
            <span>{isResetting ? tDemo("resettingDemo") : tDemo("resetDemo")}</span>
          </Button>

          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={isBusy}
            onClick={handleExitDemo}
            data-testid="demo-exit-button"
            className="h-8 text-xs text-muted-foreground hover:text-foreground"
          >
            {isExiting ? (
              <Spinner className="size-3.5" />
            ) : (
              <DirectionalIcon icon={LogOut} className="size-3.5" />
            )}
            <span>{isExiting ? tDemo("exitingDemo") : tDemo("exitDemo")}</span>
          </Button>
        </div>
      </div>
    </section>
  );
}
