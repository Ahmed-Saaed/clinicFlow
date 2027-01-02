"use client";

import { useCallback, useEffect, useState } from "react";
import type { PriceSourceType } from "@prisma/client";
import { AlertTriangle, Bell, Check, CheckCheck } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { CairoTime } from "@/components/shared/cairo-time";
import { PriceObservationDisplay } from "@/components/shared/price-observation-display";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Link } from "@/i18n/navigation";

interface NotificationItem {
  id: string;
  type:
    | "LOW_STOCK"
    | "LOW_STOCK_ESCALATION"
    | "PRICE_CHANGE"
    | "REMINDER_FAILURE"
    | "APPROVAL_OVERDUE";
  title: string;
  payload: Record<string, unknown>;
  relatedEntityType: string;
  relatedEntityId: string;
  status: "OPEN" | "ACKNOWLEDGED" | "RESOLVED";
  readAt: string | null;
  createdAt: string;
}

interface NotificationListResponse {
  items: NotificationItem[];
  unreadCount: number;
  openLowStockCount: number;
}

export interface NotificationBellProps {
  canAcknowledge: boolean;
  canViewMaterials: boolean;
}

/**
 * Header notification bell shown in `WorkspaceShell` for staff with
 * `notifications.read`. Displays unread/open alert counts and allows quick
 * mark-as-read and acknowledge actions.
 */
export function NotificationBell({
  canAcknowledge,
  canViewMaterials,
}: NotificationBellProps) {
  const t = useTranslations("notifications");
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [openLowStockCount, setOpenLowStockCount] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadNotifications = useCallback(async () => {
    setIsLoading(true);
    try {
      const response = await fetch("/api/notifications?page=1&pageSize=8", {
        cache: "no-store",
      });
      if (!response.ok) return;
      const data = (await response.json()) as NotificationListResponse;
      setItems(data.items ?? []);
      setUnreadCount(data.unreadCount ?? 0);
      setOpenLowStockCount(data.openLowStockCount ?? 0);
    } catch {
      // Quietly fail header poll; user can retry by reopening the menu.
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function fetchInitial() {
      try {
        const response = await fetch("/api/notifications?page=1&pageSize=8", {
          cache: "no-store",
        });
        if (!response.ok || cancelled) return;
        const data = (await response.json()) as NotificationListResponse;
        if (cancelled) return;
        setItems(data.items ?? []);
        setUnreadCount(data.unreadCount ?? 0);
        setOpenLowStockCount(data.openLowStockCount ?? 0);
      } catch {
        // Quietly fail header poll; user can retry by reopening the menu.
      }
    }
    void fetchInitial();
    return () => {
      cancelled = true;
    };
  }, []);

  function handleOpenChange(nextOpen: boolean) {
    setOpen(nextOpen);
    if (nextOpen) {
      void loadNotifications();
    }
  }

  async function handleMarkRead(id: string) {
    setBusyId(id);
    try {
      const response = await fetch(`/api/notifications/${id}/read`, {
        method: "POST",
      });
      if (!response.ok) {
        toast.error(t("toasts.actionError"));
        return;
      }
      toast.success(t("toasts.markedRead"));
      await loadNotifications();
    } catch {
      toast.error(t("toasts.actionError"));
    } finally {
      setBusyId(null);
    }
  }

  async function handleAcknowledge(id: string) {
    setBusyId(id);
    try {
      const response = await fetch(`/api/notifications/${id}/acknowledge`, {
        method: "POST",
      });
      if (!response.ok) {
        toast.error(t("toasts.actionError"));
        return;
      }
      toast.success(t("toasts.acknowledged"));
      await loadNotifications();
    } catch {
      toast.error(t("toasts.actionError"));
    } finally {
      setBusyId(null);
    }
  }

  const badgeCount = Math.max(unreadCount, openLowStockCount);

  return (
    <DropdownMenu open={open} onOpenChange={handleOpenChange}>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="relative"
          aria-label={t("bellLabel")}
        >
          <Bell className="size-4 text-foreground" aria-hidden="true" />
          {badgeCount > 0 ? (
            <span
              className="absolute -end-1 -top-1 flex min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-semibold leading-4 text-destructive-foreground tabular-nums"
              aria-hidden="true"
            >
              {badgeCount > 99 ? "99+" : badgeCount}
            </span>
          ) : null}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80 p-0">
        <DropdownMenuLabel className="flex items-center justify-between gap-2 px-3 py-2.5">
          <span className="text-sm font-semibold">{t("title")}</span>
          {openLowStockCount > 0 ? (
            <Badge
              variant="outline"
              className="border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] text-xs text-[var(--status-warning-fg)] tabular-nums"
            >
              {t("openLowStockBadge", { count: openLowStockCount })}
            </Badge>
          ) : null}
        </DropdownMenuLabel>
        <DropdownMenuSeparator className="my-0" />

        <div className="max-h-80 overflow-y-auto">
          {isLoading && items.length === 0 ? (
            <div className="px-3 py-6 text-center text-xs text-muted-foreground">
              ...
            </div>
          ) : items.length === 0 ? (
            <div className="flex flex-col items-center gap-1 px-4 py-6 text-center">
              <p className="text-sm font-medium text-foreground">{t("emptyTitle")}</p>
              <p className="text-xs text-muted-foreground">{t("emptyDescription")}</p>
            </div>
          ) : (
            <ul className="divide-y divide-border">
              {items.map((item) => {
                const isEscalation = item.type === "LOW_STOCK_ESCALATION";
                const isOpen = item.status === "OPEN";
                const isUnread = item.readAt === null;
                const onHand =
                  typeof item.payload.onHandQuantity === "number"
                    ? item.payload.onHandQuantity
                    : null;
                const threshold =
                  typeof item.payload.effectiveThreshold === "number"
                    ? item.payload.effectiveThreshold
                    : null;
                const digestCount =
                  typeof item.payload.lowStockCount === "number"
                    ? item.payload.lowStockCount
                    : null;

                return (
                  <li
                    key={item.id}
                    className={`flex flex-col gap-1.5 px-3 py-2.5 text-start ${
                      isUnread ? "bg-accent/40" : "bg-popover"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <AlertTriangle
                          className={`size-3.5 shrink-0 ${
                            isEscalation
                              ? "text-[var(--status-destructive-fg)]"
                              : "text-[var(--status-warning-fg)]"
                          }`}
                          aria-hidden="true"
                        />
                        <span className="truncate text-xs font-semibold text-foreground">
                          {item.title}
                        </span>
                      </div>
                      <Badge variant="outline" className="shrink-0 text-[10px]">
                        {t(`statuses.${item.status}`)}
                      </Badge>
                    </div>

                    {onHand !== null && threshold !== null ? (
                      <p className="text-xs text-muted-foreground tabular-nums">
                        {t("summary.stockLevel", { onHand, threshold })}
                      </p>
                    ) : digestCount !== null ? (
                      <p className="text-xs text-muted-foreground tabular-nums">
                        {t("summary.digestItems", { count: digestCount })}
                      </p>
                    ) : item.type === "PRICE_CHANGE" &&
                      typeof item.payload.unitPriceMinor === "number" &&
                      typeof item.payload.observedAt === "string" &&
                      typeof item.payload.sourceType === "string" &&
                      typeof item.payload.sourceReference === "string" ? (
                      <div className="flex flex-col gap-1">
                        {typeof item.payload.supplierName === "string" &&
                        typeof item.payload.percentageChange === "number" ? (
                          <p className="text-xs text-muted-foreground tabular-nums">
                            {t("summary.priceChange", {
                              supplier: item.payload.supplierName,
                              percent: `${item.payload.percentageChange > 0 ? "+" : ""}${item.payload.percentageChange.toFixed(2)}%`,
                            })}
                          </p>
                        ) : null}
                        <PriceObservationDisplay
                          unitPriceMinor={item.payload.unitPriceMinor}
                          currencyCode={
                            typeof item.payload.currencyCode === "string"
                              ? item.payload.currencyCode
                              : "EGP"
                          }
                          observedAt={item.payload.observedAt}
                          sourceType={item.payload.sourceType as PriceSourceType}
                          sourceReference={item.payload.sourceReference}
                          compact
                        />
                      </div>
                    ) : item.type === "APPROVAL_OVERDUE" &&
                      typeof item.payload.overdueCount === "number" ? (
                      <p className="text-xs text-muted-foreground tabular-nums">
                        {t("summary.approvalOverdue", {
                          count: item.payload.overdueCount,
                          insurers:
                            typeof item.payload.insurerCount === "number"
                              ? item.payload.insurerCount
                              : 1,
                        })}
                      </p>
                    ) : null}

                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <span className="text-[11px] text-muted-foreground">
                        <CairoTime value={item.createdAt} mode="dateTime" />
                      </span>
                      <div className="flex items-center gap-1">
                        {isUnread ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            disabled={busyId === item.id}
                            onClick={() => void handleMarkRead(item.id)}
                          >
                            <Check className="size-3" aria-hidden="true" />
                            <span>{t("actions.markRead")}</span>
                          </Button>
                        ) : null}
                        {canAcknowledge && isOpen ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            disabled={busyId === item.id}
                            onClick={() => void handleAcknowledge(item.id)}
                          >
                            <CheckCheck className="size-3" aria-hidden="true" />
                            <span>{t("actions.acknowledge")}</span>
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {canViewMaterials ? (
          <>
            <DropdownMenuSeparator className="my-0" />
            <div className="p-2">
              <Button
                asChild
                variant="ghost"
                size="sm"
                className="w-full justify-center text-xs"
                onClick={() => setOpen(false)}
              >
                <Link href="/materials?tab=alerts">{t("viewAllAlerts")}</Link>
              </Button>
            </div>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
