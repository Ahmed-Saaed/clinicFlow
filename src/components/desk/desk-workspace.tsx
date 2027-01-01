"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Inbox,
  MessageSquareWarning,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  UserX,
  XCircle,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ReminderDrawer } from "@/components/desk/reminder-drawer";
import { BidiIsolate } from "@/components/shared/bidi-isolate";
import { CairoTime } from "@/components/shared/cairo-time";
import { EmptyState } from "@/components/shared/empty-state";
import { ErrorState } from "@/components/shared/error-state";
import { getDomainStatusTone, StatusBadge } from "@/components/shared/status-badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { Link, useRouter } from "@/i18n/navigation";
import type {
  DeskAppointmentItemDto,
  DeskViewDto,
  NeedsAttentionItemDto,
  NeedsAttentionListDto,
} from "@/server/services/desk.service";

const POLL_INTERVAL_MS = 5_000;
const ALL_VALUE = "__ALL__";

export interface DeskDoctorOption {
  id: string;
  displayName: string;
}

export interface DeskWorkspaceProps {
  clinicName: string;
  initialData: DeskViewDto;
  doctors: DeskDoctorOption[];
  canWrite: boolean;
  canSendReminder: boolean;
}

/**
 * Live Reception Desk workspace (`/[locale]/desk`).
 *
 * Runs a single visibility-aware 5-second poll against `GET /api/desk`
 * (cancelling stale requests via `AbortController`, pausing when hidden, and
 * refreshing immediately on tab focus or local mutation) while embedding the
 * open needs-attention queue in the same payload.
 */
export function DeskWorkspace({
  clinicName,
  initialData,
  doctors,
  canWrite,
  canSendReminder,
}: DeskWorkspaceProps) {
  const tDesk = useTranslations("desk");
  const tCommon = useTranslations("common");
  const tStatuses = useTranslations("common.statuses");
  const router = useRouter();

  const [deskData, setDeskData] = useState<DeskViewDto>(initialData);
  const [serverClockOffsetMs, setServerClockOffsetMs] = useState<number>(
    () => Date.parse(initialData.serverNowUtc) - Date.now()
  );

  // Filters and pagination state
  const [day, setDay] = useState<"today" | "tomorrow">(initialData.day);
  const [doctorId, setDoctorId] = useState<string>(ALL_VALUE);
  const [statusFilter, setStatusFilter] = useState<string>(ALL_VALUE);
  const [reminderStatusFilter, setReminderStatusFilter] = useState<string>(ALL_VALUE);
  const [searchInput, setSearchInput] = useState<string>("");
  const [debouncedQuery, setDebouncedQuery] = useState<string>("");
  const [page, setPage] = useState<number>(1);

  // Live polling & error state
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [consecutiveFailures, setConsecutiveFailures] = useState<number>(0);
  const [isRestricted, setIsRestricted] = useState<boolean>(false);
  const [isHalted, setIsHalted] = useState<boolean>(false);
  const [updatingAppointmentId, setUpdatingAppointmentId] = useState<string | null>(
    null
  );

  // Cancel confirmation dialog state
  const [cancelTarget, setCancelTarget] = useState<DeskAppointmentItemDto | null>(null);

  // Reminder drawer state
  const [drawerAppointmentId, setDrawerAppointmentId] = useState<string | null>(null);

  // Needs attention secondary view state (only fetches separately when includeResolved or page > 1)
  const [includeResolved, setIncludeResolved] = useState<boolean>(false);
  const [attentionPage, setAttentionPage] = useState<number>(1);
  const [attentionList, setAttentionList] = useState<NeedsAttentionListDto | null>(
    null
  );
  const [isLoadingAttention, setIsLoadingAttention] = useState<boolean>(false);
  const [resolvingEventId, setResolvingEventId] = useState<string | null>(null);

  const pollAbortRef = useRef<AbortController | null>(null);
  const attentionAbortRef = useRef<AbortController | null>(null);

  // Debounce search input slightly to avoid rapid request churn while typing.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const fetchDesk = useCallback(
    async (options?: { manual?: boolean }) => {
      if (isHalted) return;

      pollAbortRef.current?.abort();
      const controller = new AbortController();
      pollAbortRef.current = controller;

      if (options?.manual) {
        setIsRefreshing(true);
      }

      const params = new URLSearchParams();
      params.set("day", day);
      params.set("page", String(page));
      params.set("pageSize", "50");
      if (doctorId !== ALL_VALUE) params.set("doctorId", doctorId);
      if (statusFilter !== ALL_VALUE) params.set("status", statusFilter);
      if (reminderStatusFilter !== ALL_VALUE) {
        params.set("reminderStatus", reminderStatusFilter);
      }
      if (debouncedQuery) params.set("q", debouncedQuery);

      try {
        const response = await fetch(`/api/desk?${params.toString()}`, {
          cache: "no-store",
          signal: controller.signal,
        });

        if (response.status === 401) {
          setIsHalted(true);
          router.replace("/sign-in");
          return;
        }

        if (response.status === 403) {
          setIsHalted(true);
          setIsRestricted(true);
          return;
        }

        if (!response.ok) {
          setConsecutiveFailures((prev) => prev + 1);
          return;
        }

        const data = (await response.json()) as DeskViewDto;
        setDeskData(data);
        setServerClockOffsetMs(Date.parse(data.serverNowUtc) - Date.now());
        setConsecutiveFailures(0);
      } catch (err) {
        if ((err as { name?: string })?.name === "AbortError") {
          return;
        }
        setConsecutiveFailures((prev) => prev + 1);
      } finally {
        if (options?.manual) {
          setIsRefreshing(false);
        }
      }
    },
    [
      day,
      doctorId,
      statusFilter,
      reminderStatusFilter,
      debouncedQuery,
      page,
      isHalted,
      router,
    ]
  );

  const fetchAttentionList = useCallback(async () => {
    if (!includeResolved && attentionPage === 1) {
      return;
    }

    attentionAbortRef.current?.abort();
    const controller = new AbortController();
    attentionAbortRef.current = controller;
    setIsLoadingAttention(true);

    try {
      const params = new URLSearchParams({
        includeResolved: String(includeResolved),
        page: String(attentionPage),
        pageSize: "25",
      });
      const response = await fetch(`/api/desk/needs-attention?${params.toString()}`, {
        cache: "no-store",
        signal: controller.signal,
      });

      if (response.status === 401) {
        setIsHalted(true);
        router.replace("/sign-in");
        return;
      }

      if (!response.ok) {
        toast.error(tDesk("attentionLoadError"));
        return;
      }

      const data = (await response.json()) as NeedsAttentionListDto;
      setAttentionList(data);
    } catch (err) {
      if ((err as { name?: string })?.name === "AbortError") {
        return;
      }
      toast.error(tDesk("attentionLoadError"));
    } finally {
      setIsLoadingAttention(false);
    }
  }, [includeResolved, attentionPage, router, tDesk]);

  // Refetch immediately whenever day, filters, or page change.
  const isInitialMountRef = useRef(true);
  useEffect(() => {
    if (isInitialMountRef.current) {
      isInitialMountRef.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      void fetchDesk({ manual: true });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [fetchDesk]);

  // Fetch secondary needs-attention list only when resolved history or page > 1 is active.
  useEffect(() => {
    if (!includeResolved && attentionPage === 1) {
      return;
    }
    const timer = window.setTimeout(() => {
      void fetchAttentionList();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      attentionAbortRef.current?.abort();
    };
  }, [includeResolved, attentionPage, fetchAttentionList]);

  // Single visibility-aware 5-second poll loop.
  useEffect(() => {
    if (isHalted) return;

    let intervalId: number | null = null;

    const startPolling = () => {
      if (intervalId !== null) return;
      intervalId = window.setInterval(() => {
        if (document.visibilityState === "visible") {
          void fetchDesk();
        }
      }, POLL_INTERVAL_MS);
    };

    const stopPolling = () => {
      if (intervalId !== null) {
        window.clearInterval(intervalId);
        intervalId = null;
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void fetchDesk();
        startPolling();
      } else {
        stopPolling();
        pollAbortRef.current?.abort();
      }
    };

    if (document.visibilityState === "visible") {
      startPolling();
    }

    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      stopPolling();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      pollAbortRef.current?.abort();
    };
  }, [fetchDesk, isHalted]);

  const currentServerNowMs = Date.parse(deskData.serverNowUtc);

  // Keep the open ReminderDrawer synced with the latest polled appointment row.
  const activeDrawerAppointment = useMemo(() => {
    if (!drawerAppointmentId) return null;
    return deskData.items.find((item) => item.id === drawerAppointmentId) ?? null;
  }, [deskData.items, drawerAppointmentId]);

  const hasActiveFilters =
    doctorId !== ALL_VALUE ||
    statusFilter !== ALL_VALUE ||
    reminderStatusFilter !== ALL_VALUE ||
    searchInput.trim().length > 0;

  function resetFilters() {
    setDoctorId(ALL_VALUE);
    setStatusFilter(ALL_VALUE);
    setReminderStatusFilter(ALL_VALUE);
    setSearchInput("");
    setDebouncedQuery("");
    setPage(1);
  }

  async function handleStatusUpdate(
    appointment: DeskAppointmentItemDto,
    nextStatus: "SEEN" | "NO_SHOW" | "CANCELLED"
  ) {
    if (!canWrite || updatingAppointmentId) return;

    setUpdatingAppointmentId(appointment.id);
    try {
      const response = await fetch(`/api/appointments/${appointment.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });

      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        toast.error(body?.error?.message ?? tDesk("statusUpdateError"));
        return;
      }

      toast.success(
        tDesk("statusUpdateSuccess", {
          status: tStatuses(nextStatus),
        })
      );
      setCancelTarget(null);
      await fetchDesk();
    } catch {
      toast.error(tDesk("statusUpdateError"));
    } finally {
      setUpdatingAppointmentId(null);
    }
  }

  async function handleResolveAttention(eventItem: NeedsAttentionItemDto) {
    if (!canWrite || resolvingEventId) return;

    setResolvingEventId(eventItem.id);
    try {
      const response = await fetch(
        `/api/desk/needs-attention/${eventItem.id}/resolve`,
        {
          method: "POST",
          cache: "no-store",
        }
      );

      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        toast.error(body?.error?.message ?? tDesk("resolveAttentionError"));
        return;
      }

      toast.success(tDesk("resolveAttentionSuccess"));
      await Promise.all([fetchDesk(), fetchAttentionList()]);
    } catch {
      toast.error(tDesk("resolveAttentionError"));
    } finally {
      setResolvingEventId(null);
    }
  }

  function getEventFallbackLabel(eventType: string): string {
    const knownEvents = [
      "SENT",
      "DELIVERED",
      "READ",
      "FAILED",
      "BUTTON_CONFIRM",
      "BUTTON_CANCEL",
      "TEXT_REPLY",
      "STOP_KEYWORD",
    ] as const;
    if ((knownEvents as readonly string[]).includes(eventType)) {
      return tDesk(`eventTypes.${eventType as (typeof knownEvents)[number]}`);
    }
    return tDesk("attentionNoTextFallback");
  }

  const displayedAttentionItems: NeedsAttentionItemDto[] =
    includeResolved || attentionPage > 1
      ? (attentionList?.items ?? [])
      : deskData.needsAttentionPreview;

  const openAttentionCount =
    includeResolved || attentionPage > 1
      ? (attentionList?.openCount ?? deskData.needsAttentionCount)
      : deskData.needsAttentionCount;

  const attentionTotalPages =
    includeResolved || attentionPage > 1
      ? (attentionList?.pagination.totalPages ?? 1)
      : Math.max(1, Math.ceil(deskData.needsAttentionCount / 25));

  if (isRestricted) {
    return (
      <ErrorState
        title={tDesk("restrictedTitle")}
        description={tDesk("restrictedDescription")}
      />
    );
  }

  return (
    <TooltipProvider>
      <div className="flex flex-col gap-6">
        {/* Header Bar */}
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h1 className="text-2xl font-semibold leading-[1.35] text-foreground">
              {tDesk("pageTitle")}
            </h1>
            <p className="text-sm leading-[1.6] text-muted-foreground">
              {tDesk("liveSubtitle", {
                clinicName,
                date: deskData.dateCairo,
              })}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5 text-xs text-muted-foreground"
              aria-live="polite"
            >
              <span className="size-2 rounded-full bg-primary" aria-hidden="true" />
              <span>
                {tDesk("lastUpdatedLabel")}{" "}
                <CairoTime value={deskData.serverNowUtc} mode="time" />
              </span>
            </div>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                void Promise.all([fetchDesk({ manual: true }), fetchAttentionList()])
              }
              disabled={isRefreshing}
            >
              <RefreshCw
                data-icon="inline-start"
                className={isRefreshing ? "animate-spin" : undefined}
                aria-hidden="true"
              />
              {tDesk("refreshButton")}
            </Button>
          </div>
        </header>

        {/* Non-blocking stale connection banner after 2 consecutive failures */}
        {consecutiveFailures >= 2 ? (
          <Alert variant="destructive">
            <AlertTriangle className="size-4" aria-hidden="true" />
            <AlertTitle>{tDesk("staleBannerTitle")}</AlertTitle>
            <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
              <span>{tDesk("staleBannerDescription")}</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void fetchDesk({ manual: true })}
              >
                {tCommon("retry")}
              </Button>
            </AlertDescription>
          </Alert>
        ) : null}

        {/* Day Switcher + Appointments Shortcut */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            role="group"
            aria-label={tDesk("daySwitcherLabel")}
            className="inline-flex items-center gap-1 rounded-lg border border-border bg-card p-1"
          >
            <Button
              type="button"
              size="sm"
              variant={day === "today" ? "default" : "ghost"}
              aria-pressed={day === "today"}
              onClick={() => {
                setDay("today");
                setPage(1);
              }}
            >
              {tDesk("todayButton")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant={day === "tomorrow" ? "default" : "ghost"}
              aria-pressed={day === "tomorrow"}
              onClick={() => {
                setDay("tomorrow");
                setPage(1);
              }}
            >
              {tDesk("tomorrowButton")}
            </Button>
          </div>

          <Button variant="outline" size="sm" asChild>
            <Link href="/appointments">
              <CalendarClock data-icon="inline-start" aria-hidden="true" />
              {tDesk("manageAppointmentsLink")}
            </Link>
          </Button>
        </div>

        {/* KPI Strip */}
        <section
          aria-label={tDesk("kpiSectionLabel")}
          className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6"
        >
          <Card className="py-3">
            <CardHeader className="px-4 pb-1 pt-0">
              <CardDescription className="text-xs font-medium">
                {tDesk("kpiTotal")}
              </CardDescription>
            </CardHeader>
            <CardContent className="px-4 pb-0">
              <p className="text-2xl font-semibold tabular-nums text-foreground">
                {deskData.summary.total}
              </p>
            </CardContent>
          </Card>

          <Card className="py-3">
            <CardHeader className="px-4 pb-1 pt-0">
              <CardDescription className="text-xs font-medium">
                {tDesk("kpiConfirmed")}
              </CardDescription>
            </CardHeader>
            <CardContent className="px-4 pb-0">
              <p className="text-2xl font-semibold tabular-nums text-foreground">
                {deskData.summary.confirmed}
              </p>
            </CardContent>
          </Card>

          <Card className="py-3">
            <CardHeader className="px-4 pb-1 pt-0">
              <CardDescription className="text-xs font-medium">
                {tDesk("kpiBooked")}
              </CardDescription>
            </CardHeader>
            <CardContent className="px-4 pb-0">
              <p className="text-2xl font-semibold tabular-nums text-foreground">
                {deskData.summary.booked}
              </p>
            </CardContent>
          </Card>

          <Card className="py-3">
            <CardHeader className="px-4 pb-1 pt-0">
              <CardDescription className="text-xs font-medium">
                {tDesk("kpiSeen")}
              </CardDescription>
            </CardHeader>
            <CardContent className="px-4 pb-0">
              <p className="text-2xl font-semibold tabular-nums text-foreground">
                {deskData.summary.seen}
              </p>
            </CardContent>
          </Card>

          <Card className="py-3">
            <CardHeader className="px-4 pb-1 pt-0">
              <CardDescription className="text-xs font-medium">
                {tDesk("kpiCancelledNoShow")}
              </CardDescription>
            </CardHeader>
            <CardContent className="px-4 pb-0">
              <p className="text-2xl font-semibold tabular-nums text-foreground">
                {deskData.summary.cancelled + deskData.summary.noShow}
              </p>
            </CardContent>
          </Card>

          <Card
            className={
              deskData.summary.failedReminders > 0
                ? "border-destructive/40 py-3"
                : "py-3"
            }
          >
            <CardHeader className="px-4 pb-1 pt-0">
              <CardDescription className="text-xs font-medium">
                {tDesk("kpiFailedReminders")}
              </CardDescription>
            </CardHeader>
            <CardContent className="px-4 pb-0">
              <p
                className={
                  deskData.summary.failedReminders > 0
                    ? "text-2xl font-semibold tabular-nums text-destructive"
                    : "text-2xl font-semibold tabular-nums text-foreground"
                }
              >
                {deskData.summary.failedReminders}
              </p>
            </CardContent>
          </Card>
        </section>

        {/* Main Split: Appointments List (Start) + Needs Attention Panel (End) */}
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
          {/* Daily Appointments Section */}
          <section className="flex min-w-0 flex-col gap-4">
            <Card>
              <CardHeader className="gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="text-base font-semibold">
                    {tDesk("appointmentsHeading")}
                  </CardTitle>
                  {hasActiveFilters ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={resetFilters}
                    >
                      {tDesk("resetFilters")}
                    </Button>
                  ) : null}
                </div>

                {/* Filter Bar */}
                <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="relative">
                    <Search
                      className="pointer-events-none absolute top-1/2 start-3 size-4 -translate-y-1/2 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <Input
                      value={searchInput}
                      onChange={(event) => setSearchInput(event.target.value)}
                      placeholder={tDesk("searchPlaceholder")}
                      aria-label={tDesk("searchPlaceholder")}
                      className="ps-9"
                    />
                  </div>

                  <Select
                    value={doctorId}
                    onValueChange={(value) => {
                      setDoctorId(value);
                      setPage(1);
                    }}
                  >
                    <SelectTrigger aria-label={tDesk("filterDoctorLabel")}>
                      <SelectValue placeholder={tDesk("allDoctors")} />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ALL_VALUE}>{tDesk("allDoctors")}</SelectItem>
                      {doctors.map((doctor) => (
                        <SelectItem key={doctor.id} value={doctor.id}>
                          {doctor.displayName}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  <Select
                    value={statusFilter}
                    onValueChange={(value) => {
                      setStatusFilter(value);
                      setPage(1);
                    }}
                  >
                    <SelectTrigger aria-label={tDesk("filterStatusLabel")}>
                      <SelectValue placeholder={tDesk("allStatuses")} />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ALL_VALUE}>{tDesk("allStatuses")}</SelectItem>
                      {(
                        ["BOOKED", "CONFIRMED", "SEEN", "NO_SHOW", "CANCELLED"] as const
                      ).map((status) => (
                        <SelectItem key={status} value={status}>
                          {tStatuses(status)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  <Select
                    value={reminderStatusFilter}
                    onValueChange={(value) => {
                      setReminderStatusFilter(value);
                      setPage(1);
                    }}
                  >
                    <SelectTrigger aria-label={tDesk("filterReminderLabel")}>
                      <SelectValue placeholder={tDesk("allReminderStatuses")} />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ALL_VALUE}>
                        {tDesk("allReminderStatuses")}
                      </SelectItem>
                      <SelectItem value="NONE">{tDesk("noReminderStatus")}</SelectItem>
                      {(
                        [
                          "SCHEDULED",
                          "SENT",
                          "DELIVERED",
                          "READ",
                          "FAILED",
                          "SKIPPED",
                          "CANCELLED",
                        ] as const
                      ).map((remStatus) => (
                        <SelectItem key={remStatus} value={remStatus}>
                          {tStatuses(remStatus)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </CardHeader>

              <CardContent>
                {deskData.items.length === 0 ? (
                  <EmptyState
                    icon={Inbox}
                    title={
                      hasActiveFilters
                        ? tDesk("emptyFilteredTitle")
                        : tDesk("emptyDayTitle")
                    }
                    description={
                      hasActiveFilters
                        ? tDesk("emptyFilteredDescription")
                        : tDesk("emptyDayDescription")
                    }
                    action={
                      hasActiveFilters ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={resetFilters}
                        >
                          {tDesk("resetFilters")}
                        </Button>
                      ) : (
                        <Button variant="outline" size="sm" asChild>
                          <Link href="/appointments">
                            {tDesk("manageAppointmentsLink")}
                          </Link>
                        </Button>
                      )
                    }
                  />
                ) : (
                  <>
                    {/* Desktop Table */}
                    <div className="hidden md:block">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>{tDesk("colTime")}</TableHead>
                            <TableHead>{tDesk("colPatient")}</TableHead>
                            <TableHead>{tDesk("colDoctor")}</TableHead>
                            <TableHead>{tDesk("colStatus")}</TableHead>
                            <TableHead>{tDesk("colReminder")}</TableHead>
                            <TableHead className="text-end">
                              {tDesk("colActions")}
                            </TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {deskData.items.map((item) => {
                            const isOpenStatus =
                              item.status === "BOOKED" || item.status === "CONFIRMED";
                            const isFuture =
                              Date.parse(item.startsAt) > currentServerNowMs;
                            const isBusy = updatingAppointmentId === item.id;

                            return (
                              <TableRow key={item.id}>
                                <TableCell className="whitespace-nowrap font-medium tabular-nums">
                                  <CairoTime value={item.startsAt} mode="time" />
                                </TableCell>

                                <TableCell>
                                  <div className="flex flex-col gap-0.5">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="font-medium text-foreground">
                                        {item.patient.fullName}
                                      </span>
                                      {item.patient.messagingOptedOut ? (
                                        <Badge
                                          variant="outline"
                                          className="text-[11px]"
                                        >
                                          {tDesk("optedOutBadge")}
                                        </Badge>
                                      ) : null}
                                    </div>
                                    <span className="text-xs text-muted-foreground">
                                      {item.patient.phoneE164 ? (
                                        <BidiIsolate>
                                          {item.patient.phoneE164}
                                        </BidiIsolate>
                                      ) : (
                                        "—"
                                      )}
                                    </span>
                                  </div>
                                </TableCell>

                                <TableCell className="text-sm text-muted-foreground">
                                  {item.doctor?.displayName ?? "—"}
                                </TableCell>

                                <TableCell>
                                  <StatusBadge
                                    tone={getDomainStatusTone(item.status)}
                                    label={tStatuses(item.status)}
                                  />
                                </TableCell>

                                <TableCell>
                                  {item.latestReminder ? (
                                    <div className="flex flex-col gap-1">
                                      <StatusBadge
                                        tone={getDomainStatusTone(
                                          item.latestReminder.status
                                        )}
                                        label={tStatuses(item.latestReminder.status)}
                                      />
                                      {item.latestReminder.failureCode ? (
                                        <span className="text-xs font-medium text-destructive">
                                          <BidiIsolate>
                                            {item.latestReminder.failureCode}
                                          </BidiIsolate>
                                        </span>
                                      ) : null}
                                    </div>
                                  ) : (
                                    <span className="text-xs text-muted-foreground">
                                      {tDesk("noReminderStatus")}
                                    </span>
                                  )}
                                </TableCell>

                                <TableCell className="text-end">
                                  <div className="flex flex-wrap items-center justify-end gap-1.5">
                                    {canWrite && isOpenStatus ? (
                                      <>
                                        <Button
                                          type="button"
                                          variant="outline"
                                          size="xs"
                                          disabled={isBusy}
                                          onClick={() =>
                                            void handleStatusUpdate(item, "SEEN")
                                          }
                                        >
                                          <CheckCircle2
                                            data-icon="inline-start"
                                            aria-hidden="true"
                                          />
                                          {tDesk("markSeenButton")}
                                        </Button>

                                        {isFuture ? (
                                          <Tooltip>
                                            <TooltipTrigger asChild>
                                              <span
                                                tabIndex={0}
                                                className="inline-flex rounded-md focus-visible:outline-2 focus-visible:outline-ring"
                                              >
                                                <Button
                                                  type="button"
                                                  variant="outline"
                                                  size="xs"
                                                  disabled
                                                  className="pointer-events-none"
                                                >
                                                  <UserX
                                                    data-icon="inline-start"
                                                    aria-hidden="true"
                                                  />
                                                  {tDesk("markNoShowButton")}
                                                </Button>
                                              </span>
                                            </TooltipTrigger>
                                            <TooltipContent>
                                              {tDesk("futureNoShowTooltip")}
                                            </TooltipContent>
                                          </Tooltip>
                                        ) : (
                                          <Button
                                            type="button"
                                            variant="outline"
                                            size="xs"
                                            disabled={isBusy}
                                            onClick={() =>
                                              void handleStatusUpdate(item, "NO_SHOW")
                                            }
                                          >
                                            <UserX
                                              data-icon="inline-start"
                                              aria-hidden="true"
                                            />
                                            {tDesk("markNoShowButton")}
                                          </Button>
                                        )}

                                        <Button
                                          type="button"
                                          variant="ghost"
                                          size="xs"
                                          disabled={isBusy}
                                          onClick={() => setCancelTarget(item)}
                                          className="text-destructive hover:text-destructive"
                                        >
                                          <XCircle
                                            data-icon="inline-start"
                                            aria-hidden="true"
                                          />
                                          {tDesk("cancelButton")}
                                        </Button>
                                      </>
                                    ) : null}

                                    <Button
                                      type="button"
                                      variant="secondary"
                                      size="xs"
                                      onClick={() => setDrawerAppointmentId(item.id)}
                                    >
                                      <Send
                                        data-icon="inline-start"
                                        aria-hidden="true"
                                      />
                                      {tDesk("reminderDrawerButton")}
                                    </Button>
                                  </div>
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </div>

                    {/* Mobile Cards */}
                    <div className="flex flex-col gap-3 md:hidden">
                      {deskData.items.map((item) => {
                        const isOpenStatus =
                          item.status === "BOOKED" || item.status === "CONFIRMED";
                        const isFuture = Date.parse(item.startsAt) > currentServerNowMs;
                        const isBusy = updatingAppointmentId === item.id;

                        return (
                          <div
                            key={item.id}
                            className="flex flex-col gap-3 rounded-lg border border-border bg-card p-3.5"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex flex-col gap-0.5">
                                <span className="text-sm font-semibold text-foreground">
                                  {item.patient.fullName}
                                </span>
                                <span className="text-xs text-muted-foreground">
                                  <CairoTime value={item.startsAt} mode="time" />
                                  {item.doctor ? ` · ${item.doctor.displayName}` : ""}
                                </span>
                                <span className="text-xs text-muted-foreground">
                                  {item.patient.phoneE164 ? (
                                    <BidiIsolate>{item.patient.phoneE164}</BidiIsolate>
                                  ) : (
                                    "—"
                                  )}
                                </span>
                              </div>
                              <StatusBadge
                                tone={getDomainStatusTone(item.status)}
                                label={tStatuses(item.status)}
                              />
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                {item.latestReminder ? (
                                  <StatusBadge
                                    tone={getDomainStatusTone(
                                      item.latestReminder.status
                                    )}
                                    label={tStatuses(item.latestReminder.status)}
                                  />
                                ) : (
                                  <span className="text-xs text-muted-foreground">
                                    {tDesk("noReminderStatus")}
                                  </span>
                                )}
                                {item.latestReminder?.failureCode ? (
                                  <span className="text-xs font-medium text-destructive">
                                    <BidiIsolate>
                                      {item.latestReminder.failureCode}
                                    </BidiIsolate>
                                  </span>
                                ) : null}
                              </div>

                              <Button
                                type="button"
                                variant="secondary"
                                size="xs"
                                onClick={() => setDrawerAppointmentId(item.id)}
                              >
                                <Send data-icon="inline-start" aria-hidden="true" />
                                {tDesk("reminderDrawerButton")}
                              </Button>
                            </div>

                            {canWrite && isOpenStatus ? (
                              <div className="flex flex-wrap items-center gap-2">
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="xs"
                                  disabled={isBusy}
                                  onClick={() => void handleStatusUpdate(item, "SEEN")}
                                >
                                  {tDesk("markSeenButton")}
                                </Button>

                                {isFuture ? (
                                  <Tooltip>
                                    <TooltipTrigger asChild>
                                      <span
                                        tabIndex={0}
                                        className="inline-flex rounded-md focus-visible:outline-2 focus-visible:outline-ring"
                                      >
                                        <Button
                                          type="button"
                                          variant="outline"
                                          size="xs"
                                          disabled
                                          className="pointer-events-none"
                                        >
                                          {tDesk("markNoShowButton")}
                                        </Button>
                                      </span>
                                    </TooltipTrigger>
                                    <TooltipContent>
                                      {tDesk("futureNoShowTooltip")}
                                    </TooltipContent>
                                  </Tooltip>
                                ) : (
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="xs"
                                    disabled={isBusy}
                                    onClick={() =>
                                      void handleStatusUpdate(item, "NO_SHOW")
                                    }
                                  >
                                    {tDesk("markNoShowButton")}
                                  </Button>
                                )}

                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="xs"
                                  disabled={isBusy}
                                  onClick={() => setCancelTarget(item)}
                                  className="text-destructive hover:text-destructive"
                                >
                                  {tDesk("cancelButton")}
                                </Button>
                              </div>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>

                    {/* Pagination Controls */}
                    {deskData.pagination.totalPages > 1 ? (
                      <div className="mt-4 flex items-center justify-between gap-2 border-t border-border pt-4">
                        <span className="text-xs tabular-nums text-muted-foreground">
                          {tDesk("paginationSummary", {
                            page: deskData.pagination.page,
                            totalPages: deskData.pagination.totalPages,
                            total: deskData.pagination.total,
                          })}
                        </span>
                        <div className="flex items-center gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={page <= 1}
                            onClick={() => setPage((p) => Math.max(1, p - 1))}
                          >
                            {tDesk("previousPage")}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={page >= deskData.pagination.totalPages}
                            onClick={() => setPage((p) => p + 1)}
                          >
                            {tDesk("nextPage")}
                          </Button>
                        </div>
                      </div>
                    ) : null}
                  </>
                )}
              </CardContent>
            </Card>
          </section>

          {/* Needs Attention Queue Panel */}
          <aside className="flex min-w-0 flex-col gap-4">
            <Card>
              <CardHeader className="gap-2">
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="flex items-center gap-2 text-base font-semibold">
                    <MessageSquareWarning
                      className="size-4 text-primary"
                      aria-hidden="true"
                    />
                    <span>{tDesk("attentionHeading")}</span>
                  </CardTitle>
                  <Badge
                    variant={openAttentionCount > 0 ? "destructive" : "secondary"}
                    className="tabular-nums"
                  >
                    {openAttentionCount}
                  </Badge>
                </div>
                <CardDescription className="text-xs leading-[1.5]">
                  {tDesk("attentionDescription")}
                </CardDescription>
                <div className="pt-1">
                  <Button
                    type="button"
                    variant={includeResolved ? "secondary" : "outline"}
                    size="xs"
                    aria-pressed={includeResolved}
                    onClick={() => {
                      setIncludeResolved((prev) => !prev);
                      setAttentionPage(1);
                    }}
                  >
                    {includeResolved
                      ? tDesk("hideResolvedToggle")
                      : tDesk("showResolvedToggle")}
                  </Button>
                </div>
              </CardHeader>

              <CardContent className="flex flex-col gap-3">
                {isLoadingAttention ? (
                  <p className="text-sm text-muted-foreground">
                    {tDesk("attentionLoading")}
                  </p>
                ) : displayedAttentionItems.length === 0 ? (
                  <EmptyState
                    icon={ShieldAlert}
                    title={tDesk("attentionEmptyTitle")}
                    description={tDesk("attentionEmptyDescription")}
                  />
                ) : (
                  <ul className="flex flex-col gap-3">
                    {displayedAttentionItems.map((item) => {
                      const isResolved = item.attentionResolvedAt !== null;
                      return (
                        <li
                          key={item.id}
                          className="flex flex-col gap-2 rounded-lg border border-border bg-muted/25 p-3"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex min-w-0 flex-col gap-0.5">
                              <span className="truncate text-sm font-semibold text-foreground">
                                {item.patient?.fullName ?? tDesk("unknownSender")}
                              </span>
                              <span className="text-xs text-muted-foreground">
                                {item.patient?.phoneE164 ? (
                                  <BidiIsolate>{item.patient.phoneE164}</BidiIsolate>
                                ) : (
                                  "—"
                                )}
                              </span>
                            </div>
                            <span className="shrink-0 text-[11px] text-muted-foreground">
                              <CairoTime value={item.occurredAt} mode="dateTime" />
                            </span>
                          </div>

                          <div className="rounded-md border border-border bg-background px-2.5 py-2 text-sm text-foreground">
                            {item.replyText ? (
                              <p
                                dir="auto"
                                className="whitespace-pre-wrap break-words leading-[1.55]"
                              >
                                {item.replyText}
                              </p>
                            ) : (
                              <p className="text-xs italic text-muted-foreground">
                                {getEventFallbackLabel(item.eventType)}
                              </p>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                            {item.appointment ? (
                              <span>
                                {tDesk("attentionLinkedSlot")}:{" "}
                                <CairoTime
                                  value={item.appointment.startsAt}
                                  mode="dateTime"
                                />
                              </span>
                            ) : (
                              <Badge variant="outline" className="text-[11px]">
                                {tDesk("attentionUnmatched")}
                              </Badge>
                            )}

                            {isResolved ? (
                              <span className="text-[11px] text-muted-foreground">
                                {tDesk("resolvedByLabel", {
                                  name:
                                    item.resolvedByDisplayName ?? tDesk("unknownStaff"),
                                })}
                              </span>
                            ) : canWrite ? (
                              <Button
                                type="button"
                                variant="outline"
                                size="xs"
                                disabled={resolvingEventId === item.id}
                                onClick={() => void handleResolveAttention(item)}
                              >
                                {resolvingEventId === item.id
                                  ? tDesk("resolvingButton")
                                  : tDesk("resolveButton")}
                              </Button>
                            ) : null}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}

                {attentionTotalPages > 1 ? (
                  <div className="flex items-center justify-between gap-2 border-t border-border pt-3">
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      disabled={attentionPage <= 1}
                      onClick={() => setAttentionPage((prev) => Math.max(1, prev - 1))}
                    >
                      {tDesk("previousPage")}
                    </Button>
                    <span className="text-xs tabular-nums text-muted-foreground">
                      {attentionPage} / {attentionTotalPages}
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      disabled={attentionPage >= attentionTotalPages}
                      onClick={() => setAttentionPage((prev) => prev + 1)}
                    >
                      {tDesk("nextPage")}
                    </Button>
                  </div>
                ) : null}
              </CardContent>
            </Card>
          </aside>
        </div>

        {/* Cancel Appointment Confirmation Dialog */}
        <Dialog
          open={Boolean(cancelTarget)}
          onOpenChange={(open) => {
            if (!open) setCancelTarget(null);
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{tDesk("cancelDialogTitle")}</DialogTitle>
              <DialogDescription>
                {cancelTarget
                  ? tDesk("cancelDialogDescription", {
                      patientName: cancelTarget.patient.fullName,
                    })
                  : null}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setCancelTarget(null)}
              >
                {tCommon("cancel")}
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={!cancelTarget || updatingAppointmentId === cancelTarget.id}
                onClick={() => {
                  if (cancelTarget) {
                    void handleStatusUpdate(cancelTarget, "CANCELLED");
                  }
                }}
              >
                {tDesk("confirmCancelButton")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Reminder Drawer (Sheet side="end") */}
        <ReminderDrawer
          appointment={activeDrawerAppointment}
          open={Boolean(drawerAppointmentId)}
          onOpenChange={(open) => {
            if (!open) setDrawerAppointmentId(null);
          }}
          canSendReminder={canSendReminder}
          serverClockOffsetMs={serverClockOffsetMs}
          onResendComplete={() => void fetchDesk()}
        />
      </div>
    </TooltipProvider>
  );
}
