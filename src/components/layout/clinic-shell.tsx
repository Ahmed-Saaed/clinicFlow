"use client";

import { useState, type ReactNode } from "react";
import { Menu, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { LocaleSwitcher } from "@/components/shared/locale-switcher";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Link, usePathname } from "@/i18n/navigation";
import { cn } from "@/lib/utils";

export interface ClinicNavItem {
  /** Locale-free internal route path (e.g. `"/design-system"` or `"/desk"`). */
  href: string;
  /** Localized navigation label. */
  label: string;
  /** Lucide icon component passed by reference. */
  icon: LucideIcon;
  /** Optional counter or status pill shown at the inline end of the nav item. */
  badge?: string | number;
}

export interface ClinicShellProps {
  /** Active clinic display name shown in the sidebar header and top bar. */
  clinicName: string;
  /** Navigation links rendered in the desktop start sidebar and mobile drawer. */
  navItems: ClinicNavItem[];
  /** Optional top-bar user menu or role badge slot (connected to auth in Feature 5). */
  userSlot?: ReactNode;
  children: ReactNode;
}

/**
 * Checks whether a nav item matches the active route by exact match or path prefix.
 */
function isNavItemActive(pathname: string, href: string): boolean {
  if (href === "/") {
    return pathname === "/";
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

interface SidebarNavListProps {
  navItems: ClinicNavItem[];
  pathname: string;
  onNavigate?: () => void;
}

function SidebarNavList({ navItems, pathname, onNavigate }: SidebarNavListProps) {
  return (
    <nav className="flex flex-1 flex-col gap-1 p-3" aria-label="Main navigation">
      {navItems.map((item) => {
        const Icon = item.icon;
        const active = isNavItemActive(pathname, item.href);

        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={onNavigate}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex items-center justify-between gap-2.5 rounded-md px-3 py-2 text-sm font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
              active
                ? "bg-sidebar-accent text-sidebar-accent-foreground"
                : "text-sidebar-foreground/80 hover:bg-secondary hover:text-sidebar-foreground"
            )}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <Icon className="size-4 shrink-0" aria-hidden="true" />
              <span className="truncate">{item.label}</span>
            </span>
            {item.badge !== undefined ? (
              <Badge variant="secondary" className="shrink-0 tabular-nums text-xs">
                {item.badge}
              </Badge>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}

/**
 * Responsive bilingual workspace shell for all ClinicFlow authenticated screens.
 *
 * - Desktop (`lg` and above): fixed `w-64` logical `start` sidebar.
 * - Mobile / tablet: slide-over `Sheet` drawer (`side="start"`) that closes on navigation.
 * - Top bar: sticky header with clinic name (`truncate`), `LocaleSwitcher`, and optional `userSlot`.
 */
export function ClinicShell({
  clinicName,
  navItems,
  userSlot,
  children,
}: ClinicShellProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const pathname = usePathname();
  const tCommon = useTranslations("common");
  const tNav = useTranslations("nav");

  return (
    <div className="flex min-h-screen w-full bg-background text-foreground">
      {/* Desktop logical start sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col border-e border-sidebar-border bg-sidebar lg:flex">
        <div className="flex h-14 items-center gap-2.5 px-4">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary text-sm font-bold text-primary-foreground">
            CF
          </div>
          <div className="flex min-w-0 flex-col">
            <span className="truncate text-sm font-semibold text-sidebar-foreground">
              {tCommon("appName")}
            </span>
            <span className="truncate text-xs text-muted-foreground">
              {tNav("clinicWorkspace")}
            </span>
          </div>
        </div>
        <Separator />
        <SidebarNavList navItems={navItems} pathname={pathname} />
      </aside>

      {/* Main workspace column */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-border bg-card/95 px-4 backdrop-blur-xs lg:px-6">
          <div className="flex min-w-0 items-center gap-3">
            {/* Mobile slide-over drawer trigger */}
            <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
              <SheetTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="lg:hidden"
                  aria-label={tCommon("openMenu")}
                >
                  <Menu aria-hidden="true" />
                </Button>
              </SheetTrigger>
              <SheetContent
                side="start"
                closeLabel={tCommon("close")}
                className="w-64 p-0"
              >
                <SheetHeader className="flex h-14 flex-row items-center gap-2.5 px-4 py-0">
                  <div className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary text-sm font-bold text-primary-foreground">
                    CF
                  </div>
                  <SheetTitle className="truncate text-sm font-semibold">
                    {clinicName}
                  </SheetTitle>
                </SheetHeader>
                <Separator />
                <SidebarNavList
                  navItems={navItems}
                  pathname={pathname}
                  onNavigate={() => setMobileOpen(false)}
                />
              </SheetContent>
            </Sheet>

            <h1 className="truncate text-sm font-semibold text-foreground sm:text-base">
              {clinicName}
            </h1>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <LocaleSwitcher />
            {userSlot}
          </div>
        </header>

        <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 p-4 lg:p-6">
          {children}
        </main>
      </div>
    </div>
  );
}
