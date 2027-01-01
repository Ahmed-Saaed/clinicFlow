"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  CalendarClock,
  CheckCircle2,
  FileSpreadsheet,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  UserCheck,
  UserX,
  XCircle,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { AppointmentFormDialog } from "@/components/appointments/appointment-form-dialog";
import { CsvImportDialog } from "@/components/appointments/csv-import-dialog";
import { BidiIsolate } from "@/components/shared/bidi-isolate";
import { CairoTime } from "@/components/shared/cairo-time";
import { EmptyState } from "@/components/shared/empty-state";
import { ErrorState } from "@/components/shared/error-state";
import { LoadingState } from "@/components/shared/loading-state";
import { StatusBadge, getDomainStatusTone } from "@/components/shared/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
import { formatPhoneDisplay } from "@/lib/format/phone";
import {
  APPOINTMENT_STATUSES,
  type AppointmentDto,
  type AppointmentListResult,
  type AppointmentStatusValue,
  type DoctorDto,
} from "@/server/services/appointment.service";

type DatePreset = "upcoming" | "today" | "tomorrow" | "all" | "custom";

const ALL_VALUE = "__all__";

export interface AppointmentsWorkspaceProps {
  initialData: AppointmentListResult;
  initialDoctors: DoctorDto[];
  todayCairo: string;
  tomorrowCairo: string;
  canWrite: boolean;
}

/**
 * Main clinic Appointments workspace screen:
 * - Cairo calendar date presets + custom date, status, doctor, and search filters
 * - Summary KPI cards with tabular numerals
 * - Responsive desktop table and mobile card view
 * - Manual appointment creation/editing and forgiving CSV batch import
 */
export function AppointmentsWorkspace({
  initialData,
  initialDoctors,
  todayCairo,
  tomorrowCairo,
  canWrite,
}: AppointmentsWorkspaceProps) {
  const t = useTranslations("appointments");
  const tCommon = useTranslations("common");
  const tStates = useTranslations("states");

  const [appointments, setAppointments] = useState<AppointmentDto[]>(initialData.items);
  const [nextCursor, setNextCursor] = useState<string | null>(initialData.nextCursor);
  const [totalCount, setTotalCount] = useState<number>(initialData.totalCount);
  const [statusCounts, setStatusCounts] = useState(initialData.statusCounts);
  const [doctors, setDoctors] = useState<DoctorDto[]>(initialDoctors);

  // Filter state
  const [datePreset, setDatePreset] = useState<DatePreset>("upcoming");
  const [customDate, setCustomDate] = useState<string>(todayCairo);
  const [statusFilter, setStatusFilter] = useState<string>(ALL_VALUE);
  const [doctorFilter, setDoctorFilter] = useState<string>(ALL_VALUE);
  const [searchInput, setSearchInput] = useState<string>("");
  const [debouncedSearch, setDebouncedSearch] = useState<string>("");

  // Async state
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  // Dialogs
  const [formOpen, setFormOpen] = useState(false);
  const [editingAppointment, setEditingAppointment] = useState<AppointmentDto | null>(
    null
  );
  const [importOpen, setImportOpen] = useState(false);

  const isFirstRender = useRef(true);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const buildQueryParams = useCallback(
    (cursor?: string | null) => {
      const params = new URLSearchParams();
      if (datePreset === "today") {
        params.set("date", todayCairo);
      } else if (datePreset === "tomorrow") {
        params.set("date", tomorrowCairo);
      } else if (datePreset === "upcoming") {
        params.set("dateFrom", todayCairo);
      } else if (datePreset === "custom" && customDate) {
        params.set("date", customDate);
      }

      if (statusFilter !== ALL_VALUE) {
        params.set("status", statusFilter);
      }
      if (doctorFilter !== ALL_VALUE) {
        params.set("doctorId", doctorFilter);
      }
      if (debouncedSearch.length > 0) {
        params.set("q", debouncedSearch);
      }
      if (cursor) {
        params.set("cursor", cursor);
      }
      return params;
    },
    [
      datePreset,
      todayCairo,
      tomorrowCairo,
      customDate,
      statusFilter,
      doctorFilter,
      debouncedSearch,
    ]
  );

  const fetchAppointments = useCallback(
    async (options?: { append?: boolean; cursor?: string | null }) => {
      const append = options?.append ?? false;
      if (append) {
        setIsLoadingMore(true);
      } else {
        setIsLoading(true);
        setLoadError(null);
      }

      try {
        const params = buildQueryParams(options?.cursor);
        const response = await fetch(`/api/appointments?${params.toString()}`, {
          cache: "no-store",
        });

        const payload = (await response.json()) as AppointmentListResult & {
          error?: { message?: string };
        };

        if (!response.ok) {
          throw new Error(payload.error?.message ?? t("errors.loadFailed"));
        }

        if (append) {
          setAppointments((prev) => [...prev, ...payload.items]);
        } else {
          setAppointments(payload.items);
        }
        setNextCursor(payload.nextCursor);
        setTotalCount(payload.totalCount);
        setStatusCounts(payload.statusCounts);
        setNowMs(Date.now());
      } catch (error) {
        const message = error instanceof Error ? error.message : t("errors.loadFailed");
        if (append) {
          toast.error(message);
        } else {
          setLoadError(message);
        }
      } finally {
        setIsLoading(false);
        setIsLoadingMore(false);
      }
    },
    [buildQueryParams, t]
  );

  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }
    void fetchAppointments();
  }, [fetchAppointments]);

  async function refreshDoctors() {
    try {
      const response = await fetch("/api/doctors", { cache: "no-store" });
      if (!response.ok) {
        return;
      }
      const payload = (await response.json()) as { doctors: DoctorDto[] };
      setDoctors(payload.doctors);
    } catch {
      // Keep existing doctor list if background refresh fails.
    }
  }

  async function handleStatusChange(
    appointment: AppointmentDto,
    nextStatus: AppointmentStatusValue
  ) {
    if (updatingId) {
      return;
    }

    if (
      nextStatus === "NO_SHOW" &&
      new Date(appointment.startsAt).getTime() > Date.now()
    ) {
      toast.error(t("errors.noShowFuture"));
      return;
    }

    setUpdatingId(appointment.id);
    try {
      const response = await fetch(`/api/appointments/${appointment.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });

      const payload = (await response.json()) as {
        error?: { message?: string };
      };

      if (!response.ok) {
        toast.error(payload.error?.message ?? t("errors.statusUpdateFailed"));
        return;
      }

      toast.success(t("toasts.statusUpdated"));
      await fetchAppointments();
    } catch {
      toast.error(t("errors.statusUpdateFailed"));
    } finally {
      setUpdatingId(null);
    }
  }

  function handleClearFilters() {
    setDatePreset("upcoming");
    setCustomDate(todayCairo);
    setStatusFilter(ALL_VALUE);
    setDoctorFilter(ALL_VALUE);
    setSearchInput("");
    setDebouncedSearch("");
  }

  function openCreateDialog() {
    setEditingAppointment(null);
    setFormOpen(true);
  }

  function openEditDialog(appointment: AppointmentDto) {
    setEditingAppointment(appointment);
    setFormOpen(true);
  }

  const cancelledAndNoShowCount = statusCounts.CANCELLED + statusCounts.NO_SHOW;
  const hasActiveFilters =
    datePreset !== "upcoming" ||
    statusFilter !== ALL_VALUE ||
    doctorFilter !== ALL_VALUE ||
    debouncedSearch.length > 0;

  return (
    <div className="flex flex-col gap-6">
      {/* Page Header */}
      <header className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">
            {t("pageTitle")}
          </h1>
          <p className="text-sm text-muted-foreground">{t("pageDescription")}</p>
        </div>

        {canWrite ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" onClick={() => setImportOpen(true)}>
              <FileSpreadsheet data-icon="inline-start" aria-hidden="true" />
              <span>{t("actions.importCsv")}</span>
            </Button>
            <Button type="button" onClick={openCreateDialog}>
              <Plus data-icon="inline-start" aria-hidden="true" />
              <span>{t("actions.newAppointment")}</span>
            </Button>
          </div>
        ) : null}
      </header>

      {/* Summary KPI Strip */}
      <section
        aria-label={t("pageTitle")}
        className="grid grid-cols-2 gap-3 lg:grid-cols-4"
      >
        <Card>
          <CardContent className="flex flex-col gap-1 p-4">
            <span className="text-xs font-medium text-muted-foreground">
              {t("stats.total")}
            </span>
            <span className="text-2xl font-semibold tabular-nums text-foreground">
              {totalCount}
            </span>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex flex-col gap-1 p-4">
            <span className="text-xs font-medium text-muted-foreground">
              {t("stats.booked")}
            </span>
            <span className="text-2xl font-semibold tabular-nums text-status-info-fg">
              {statusCounts.BOOKED}
            </span>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex flex-col gap-1 p-4">
            <span className="text-xs font-medium text-muted-foreground">
              {t("stats.confirmed")}
            </span>
            <span className="text-2xl font-semibold tabular-nums text-status-success-fg">
              {statusCounts.CONFIRMED}
            </span>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex flex-col gap-1 p-4">
            <span className="text-xs font-medium text-muted-foreground">
              {t("stats.cancelledOrNoShow")}
            </span>
            <span className="text-2xl font-semibold tabular-nums text-status-destructive-fg">
              {cancelledAndNoShowCount}
            </span>
          </CardContent>
        </Card>
      </section>

      {/* Filter Toolbar */}
      <Card>
        <CardContent className="flex flex-col gap-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ["upcoming", t("filters.allUpcoming")],
                  ["today", t("filters.today")],
                  ["tomorrow", t("filters.tomorrow")],
                  ["all", t("filters.allDates")],
                ] as const
              ).map(([preset, label]) => (
                <Button
                  key={preset}
                  type="button"
                  size="sm"
                  variant={datePreset === preset ? "default" : "outline"}
                  onClick={() => setDatePreset(preset)}
                >
                  {label}
                </Button>
              ))}

              <Input
                type="date"
                value={datePreset === "custom" ? customDate : ""}
                onChange={(event) => {
                  const next = event.target.value;
                  if (next) {
                    setCustomDate(next);
                    setDatePreset("custom");
                  } else {
                    setDatePreset("upcoming");
                  }
                }}
                aria-label={t("filters.pickDate")}
                className="h-8 w-40 text-xs"
              />
            </div>

            <div className="flex items-center gap-2">
              {hasActiveFilters ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleClearFilters}
                >
                  {t("actions.clearFilters")}
                </Button>
              ) : null}
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isLoading}
                onClick={() => void fetchAppointments()}
              >
                <RefreshCw
                  data-icon="inline-start"
                  className={isLoading ? "animate-spin" : undefined}
                  aria-hidden="true"
                />
                <span>{t("actions.refresh")}</span>
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
            <div className="relative md:col-span-6">
              <Search
                className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                type="search"
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
                placeholder={t("filters.searchPlaceholder")}
                aria-label={t("filters.searchLabel")}
                className="ps-9"
              />
            </div>

            <div className="md:col-span-3">
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger aria-label={t("filters.allStatuses")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL_VALUE}>{t("filters.allStatuses")}</SelectItem>
                  {APPOINTMENT_STATUSES.map((status) => (
                    <SelectItem key={status} value={status}>
                      {tCommon(`statuses.${status}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="md:col-span-3">
              <Select value={doctorFilter} onValueChange={setDoctorFilter}>
                <SelectTrigger aria-label={t("filters.allDoctors")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL_VALUE}>{t("filters.allDoctors")}</SelectItem>
                  {doctors.map((doctor) => (
                    <SelectItem key={doctor.id} value={doctor.id}>
                      {doctor.displayName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Main Content Area: Loading / Error / Empty / Data */}
      {isLoading ? (
        <LoadingState />
      ) : loadError ? (
        <ErrorState
          title={tStates("errorTitle")}
          description={loadError}
          onRetry={() => void fetchAppointments()}
        />
      ) : appointments.length === 0 ? (
        <EmptyState
          icon={CalendarClock}
          title={t("empty.title")}
          description={t("empty.description")}
          action={
            canWrite ? (
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button type="button" onClick={openCreateDialog}>
                  <Plus data-icon="inline-start" aria-hidden="true" />
                  <span>{t("actions.newAppointment")}</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setImportOpen(true)}
                >
                  <FileSpreadsheet data-icon="inline-start" aria-hidden="true" />
                  <span>{t("actions.importCsv")}</span>
                </Button>
              </div>
            ) : undefined
          }
        />
      ) : (
        <div className="flex flex-col gap-4">
          {/* Desktop Table */}
          <Card className="hidden md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-start">{t("table.time")}</TableHead>
                  <TableHead className="text-start">{t("table.patient")}</TableHead>
                  <TableHead className="text-start">
                    {t("table.doctorBranch")}
                  </TableHead>
                  <TableHead className="text-start">{t("table.status")}</TableHead>
                  {canWrite ? (
                    <TableHead className="w-20 text-end">
                      {t("table.actions")}
                    </TableHead>
                  ) : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {appointments.map((appointment) => {
                  const isFuture = new Date(appointment.startsAt).getTime() > nowMs;
                  return (
                    <TableRow key={appointment.id}>
                      <TableCell className="align-top">
                        <div className="flex flex-col gap-0.5">
                          <span className="text-sm font-medium text-foreground">
                            <CairoTime value={appointment.startsAt} mode="dateTime" />
                          </span>
                          {appointment.endsAt ? (
                            <span className="text-xs text-muted-foreground">
                              <CairoTime value={appointment.endsAt} mode="time" />
                            </span>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell className="align-top">
                        <div className="flex flex-col gap-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-medium text-foreground">
                              {appointment.patient.fullName}
                            </span>
                            {appointment.patient.messagingOptedOut ? (
                              <Badge
                                variant="outline"
                                className="border-status-destructive-border bg-status-destructive-bg text-xs text-status-destructive-fg"
                              >
                                {t("table.optedOutBadge")}
                              </Badge>
                            ) : null}
                          </div>
                          {appointment.patient.phoneE164 ? (
                            <span className="text-xs text-muted-foreground">
                              <BidiIsolate>
                                {formatPhoneDisplay(appointment.patient.phoneE164)}
                              </BidiIsolate>
                            </span>
                          ) : null}
                          {appointment.operationalNotes ? (
                            <p className="max-w-xs truncate text-xs text-muted-foreground">
                              {appointment.operationalNotes}
                            </p>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell className="align-top">
                        <div className="flex flex-col gap-0.5">
                          <span className="text-sm text-foreground">
                            {appointment.doctor?.displayName ??
                              t("table.unassignedDoctor")}
                          </span>
                          {appointment.branchName ? (
                            <span className="text-xs text-muted-foreground">
                              {appointment.branchName}
                            </span>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell className="align-top">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <StatusBadge
                            tone={getDomainStatusTone(appointment.status)}
                            label={tCommon(`statuses.${appointment.status}`)}
                          />
                          <Badge variant="secondary" className="text-xs">
                            {appointment.source === "IMPORT"
                              ? t("table.sourceImport")
                              : t("table.sourceManual")}
                          </Badge>
                        </div>
                      </TableCell>
                      {canWrite ? (
                        <TableCell className="align-top text-end">
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                disabled={updatingId === appointment.id}
                                aria-label={t("actions.rowMenuLabel")}
                              >
                                <MoreHorizontal className="size-4" aria-hidden="true" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="w-52">
                              <DropdownMenuItem
                                onSelect={() => openEditDialog(appointment)}
                              >
                                <Pencil className="size-4" aria-hidden="true" />
                                <span>{t("actions.edit")}</span>
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              {appointment.status !== "CONFIRMED" ? (
                                <DropdownMenuItem
                                  onSelect={() =>
                                    void handleStatusChange(appointment, "CONFIRMED")
                                  }
                                >
                                  <CheckCircle2
                                    className="size-4 text-status-success-fg"
                                    aria-hidden="true"
                                  />
                                  <span>{t("actions.confirm")}</span>
                                </DropdownMenuItem>
                              ) : null}
                              {appointment.status !== "SEEN" ? (
                                <DropdownMenuItem
                                  onSelect={() =>
                                    void handleStatusChange(appointment, "SEEN")
                                  }
                                >
                                  <UserCheck className="size-4" aria-hidden="true" />
                                  <span>{t("actions.markSeen")}</span>
                                </DropdownMenuItem>
                              ) : null}
                              {appointment.status !== "NO_SHOW" ? (
                                <DropdownMenuItem
                                  disabled={isFuture}
                                  onSelect={() =>
                                    void handleStatusChange(appointment, "NO_SHOW")
                                  }
                                >
                                  <UserX
                                    className="size-4 text-status-destructive-fg"
                                    aria-hidden="true"
                                  />
                                  <span>{t("actions.markNoShow")}</span>
                                </DropdownMenuItem>
                              ) : null}
                              {appointment.status !== "CANCELLED" ? (
                                <DropdownMenuItem
                                  onSelect={() =>
                                    void handleStatusChange(appointment, "CANCELLED")
                                  }
                                  className="text-destructive focus:text-destructive"
                                >
                                  <XCircle className="size-4" aria-hidden="true" />
                                  <span>{t("actions.cancelAppointment")}</span>
                                </DropdownMenuItem>
                              ) : null}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </TableCell>
                      ) : null}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </Card>

          {/* Mobile Card List (< md) */}
          <div className="flex flex-col gap-3 md:hidden">
            {appointments.map((appointment) => {
              const isFuture = new Date(appointment.startsAt).getTime() > nowMs;
              return (
                <Card key={appointment.id}>
                  <CardContent className="flex flex-col gap-3 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex flex-col gap-0.5">
                        <span className="text-sm font-semibold text-foreground">
                          {appointment.patient.fullName}
                        </span>
                        {appointment.patient.phoneE164 ? (
                          <span className="text-xs text-muted-foreground">
                            <BidiIsolate>
                              {formatPhoneDisplay(appointment.patient.phoneE164)}
                            </BidiIsolate>
                          </span>
                        ) : null}
                      </div>
                      <StatusBadge
                        tone={getDomainStatusTone(appointment.status)}
                        label={tCommon(`statuses.${appointment.status}`)}
                      />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                      <CairoTime value={appointment.startsAt} mode="dateTime" />
                      <span>
                        {appointment.doctor?.displayName ?? t("table.unassignedDoctor")}
                        {appointment.branchName ? ` · ${appointment.branchName}` : ""}
                      </span>
                    </div>

                    {canWrite ? (
                      <div className="flex flex-wrap items-center gap-2 border-t border-border pt-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => openEditDialog(appointment)}
                        >
                          {t("actions.edit")}
                        </Button>
                        {appointment.status !== "CONFIRMED" ? (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            disabled={updatingId === appointment.id}
                            onClick={() =>
                              void handleStatusChange(appointment, "CONFIRMED")
                            }
                          >
                            {t("actions.confirm")}
                          </Button>
                        ) : null}
                        {!isFuture && appointment.status !== "NO_SHOW" ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={updatingId === appointment.id}
                            onClick={() =>
                              void handleStatusChange(appointment, "NO_SHOW")
                            }
                          >
                            {t("actions.markNoShow")}
                          </Button>
                        ) : null}
                      </div>
                    ) : null}
                  </CardContent>
                </Card>
              );
            })}
          </div>

          {/* Cursor Pagination */}
          {nextCursor ? (
            <div className="flex justify-center">
              <Button
                type="button"
                variant="outline"
                disabled={isLoadingMore}
                onClick={() =>
                  void fetchAppointments({ append: true, cursor: nextCursor })
                }
              >
                {isLoadingMore ? tCommon("loading") : t("actions.loadMore")}
              </Button>
            </div>
          ) : null}
        </div>
      )}

      {/* Modals */}
      <AppointmentFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        appointment={editingAppointment}
        defaultDate={datePreset === "tomorrow" ? tomorrowCairo : todayCairo}
        doctors={doctors}
        onDoctorCreated={(doctor) => {
          setDoctors((prev) =>
            [...prev, doctor].sort((a, b) => a.displayName.localeCompare(b.displayName))
          );
        }}
        onSaved={() => {
          void fetchAppointments();
        }}
      />

      <CsvImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        sampleDate={tomorrowCairo}
        onImported={() => {
          void fetchAppointments();
          void refreshDoctors();
        }}
      />
    </div>
  );
}
