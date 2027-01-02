"use client";

import { useState, type ReactNode } from "react";
import {
  BarChart3,
  Building2,
  CalendarClock,
  CalendarDays,
  Check,
  ChevronDown,
  FileCheck2,
  LogOut,
  Package,
  Settings,
  UserCircle2,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ClinicShell, type ClinicNavItem } from "@/components/layout/clinic-shell";
import { DemoSandboxBanner } from "@/components/workspace/demo-sandbox-banner";
import { NotificationBell } from "@/components/workspace/notification-bell";
import { BidiIsolate } from "@/components/shared/bidi-isolate";
import { DirectionalIcon } from "@/components/shared/directional-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useRouter } from "@/i18n/navigation";
import { authClient } from "@/server/auth/client";
import type { Permission } from "@/server/auth/permissions";
import type { AvailableClinicSummary } from "@/server/auth/session";
import type { ClinicRole } from "@/server/db/tenant";

export interface WorkspaceShellProps {
  user: {
    id: string;
    email: string;
    displayName: string;
  };
  activeClinic: {
    id: string;
    name: string;
    isDemo: boolean;
  };
  role: ClinicRole;
  effectivePermissions: Permission[];
  availableClinics: AvailableClinicSummary[];
  children: ReactNode;
}

/**
 * Authenticated workspace shell wiring `ClinicShell` to real server-verified
 * user context, permission-filtered navigation, clinic switching, and sign out.
 */
export function WorkspaceShell({
  user,
  activeClinic,
  role,
  effectivePermissions,
  availableClinics,
  children,
}: WorkspaceShellProps) {
  const tNav = useTranslations("nav");
  const tAuth = useTranslations("auth");
  const tWorkspace = useTranslations("workspace");
  const router = useRouter();

  const [isSwitching, setIsSwitching] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);

  const permissionSet = new Set<Permission>(effectivePermissions);

  const navItems: ClinicNavItem[] = [
    {
      href: "/desk",
      label: tNav("desk"),
      icon: CalendarDays,
    },
  ];

  if (permissionSet.has("appointments.read")) {
    navItems.push({
      href: "/appointments",
      label: tNav("appointments"),
      icon: CalendarClock,
    });
  }

  if (permissionSet.has("appointments.reminders.read")) {
    navItems.push({
      href: "/measurement",
      label: tNav("measurement"),
      icon: BarChart3,
    });
  }

  if (permissionSet.has("materials.read")) {
    navItems.push({
      href: "/materials",
      label: tNav("materials"),
      icon: Package,
    });
  }

  if (permissionSet.has("approvals.read")) {
    navItems.push({
      href: "/approvals",
      label: tNav("insurance"),
      icon: FileCheck2,
    });
  }

  if (permissionSet.has("clinic.settings.write") || permissionSet.has("staff.read")) {
    navItems.push({
      href: "/settings",
      label: tNav("settings"),
      icon: Settings,
    });
  }

  async function handleSwitchClinic(clinic: AvailableClinicSummary) {
    if (clinic.id === activeClinic.id || isSwitching) {
      return;
    }

    setIsSwitching(true);
    try {
      const response = await fetch("/api/workspace/switch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clinicId: clinic.id }),
      });

      if (!response.ok) {
        toast.error(tWorkspace("switchClinicError"));
        return;
      }

      toast.success(tWorkspace("switchClinicSuccess", { clinicName: clinic.name }));
      router.refresh();
    } catch {
      toast.error(tWorkspace("switchClinicError"));
    } finally {
      setIsSwitching(false);
    }
  }

  async function handleSignOut() {
    if (isSigningOut) {
      return;
    }

    setIsSigningOut(true);
    try {
      await authClient.signOut();
      toast.success(tAuth("signedOutToast"));
      router.replace("/sign-in");
      router.refresh();
    } catch {
      toast.error(tAuth("signOutError"));
      setIsSigningOut(false);
    }
  }

  const roleLabel = tWorkspace(`roles.${role}`);

  const userSlot = (
    <div className="flex items-center gap-2">
      {activeClinic.isDemo ? (
        <Badge variant="secondary" className="hidden sm:inline-flex">
          {tWorkspace("demoBadge")}
        </Badge>
      ) : null}

      {permissionSet.has("notifications.read") ? (
        <NotificationBell
          canAcknowledge={
            permissionSet.has("materials.alerts.manage") ||
            permissionSet.has("notifications.manage")
          }
          canViewMaterials={permissionSet.has("materials.read")}
        />
      ) : null}

      {availableClinics.length > 1 ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isSwitching}
              aria-label={tWorkspace("switchClinicLabel")}
            >
              <Building2 data-icon="inline-start" aria-hidden="true" />
              <span className="hidden max-w-36 truncate sm:inline">
                {activeClinic.name}
              </span>
              <ChevronDown className="size-3.5" aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            <DropdownMenuLabel>{tWorkspace("switchClinicLabel")}</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {availableClinics.map((clinic) => (
              <DropdownMenuItem
                key={clinic.id}
                onSelect={() => handleSwitchClinic(clinic)}
                className="flex items-center justify-between gap-2"
              >
                <span className="truncate">{clinic.name}</span>
                {clinic.id === activeClinic.id ? (
                  <Check className="size-4 text-primary" aria-hidden="true" />
                ) : null}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="gap-2"
            aria-label={tWorkspace("accountMenuLabel")}
          >
            <UserCircle2 className="size-4 text-primary" aria-hidden="true" />
            <span className="hidden max-w-32 truncate text-sm font-medium sm:inline">
              {user.displayName}
            </span>
            <Badge variant="outline" className="hidden text-xs md:inline-flex">
              {roleLabel}
            </Badge>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          <DropdownMenuLabel className="flex flex-col gap-1">
            <span className="truncate text-sm font-semibold text-foreground">
              {user.displayName}
            </span>
            <span className="truncate text-xs font-normal text-muted-foreground">
              <BidiIsolate>{user.email}</BidiIsolate>
            </span>
            <div className="pt-1">
              <Badge variant="secondary" className="text-xs">
                {roleLabel}
              </Badge>
            </div>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            disabled={isSigningOut}
            onSelect={handleSignOut}
            className="text-destructive focus:text-destructive"
          >
            <DirectionalIcon icon={LogOut} className="size-4" />
            <span>{tAuth("signOut")}</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );

  return (
    <ClinicShell clinicName={activeClinic.name} navItems={navItems} userSlot={userSlot}>
      {activeClinic.isDemo ? <DemoSandboxBanner currentRole={role} /> : null}
      {children}
    </ClinicShell>
  );
}
