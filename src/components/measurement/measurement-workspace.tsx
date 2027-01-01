"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Download, FileSpreadsheet, Info, RefreshCw } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
import type { DeskDoctorOption } from "@/components/desk/desk-workspace";
import type {
  MeasurementMessageLogDto,
  MeasurementSummaryDto,
} from "@/server/services/measurement.service";

const ALL_VALUE = "__ALL__";

export interface MeasurementWorkspaceProps {
  clinicName: string;
  todayCairo: string;
  last7FromCairo: string;
  last30FromCairo: string;
  initialSummary: MeasurementSummaryDto;
  initialLog: MeasurementMessageLogDto;
  doctors: DeskDoctorOption[];
  canExport: boolean;
}

function formatPercent(value: number | null): string {
  if (value === null) return "—";
  return `${value.toFixed(1)}%`;
}

/**
 * Reminder Measurement & Message Log workspace (`/[locale]/measurement`).
 *
 * Displays date-range reconciled reminder outcomes (`sent = confirmed +
 * cancelled + noReply`), delivery and appointment metrics, a zero-filled daily
 * breakdown, a paginated message log, and an owner/auditor gated CSV export.
 */
export function MeasurementWorkspace({
  clinicName,
  todayCairo,
  last7FromCairo,
  last30FromCairo,
  initialSummary,
  initialLog,
  doctors,
  canExport,
}: MeasurementWorkspaceProps) {
  const t = useTranslations("measurement");
  const tDesk = useTranslations("desk");
  const tStatuses = useTranslations("common.statuses");

  const [fromDate, setFromDate] = useState<string>(initialSummary.range.from);
  const [toDate, setToDate] = useState<string>(initialSummary.range.to);
  const [doctorId, setDoctorId] = useState<string>(ALL_VALUE);
  const [direction, setDirection] = useState<string>(ALL_VALUE);
  const [eventType, setEventType] = useState<string>(ALL_VALUE);
  const [page, setPage] = useState<number>(1);

  const [summary, setSummary] = useState<MeasurementSummaryDto>(initialSummary);
  const [log, setLog] = useState<MeasurementMessageLogDto>(initialLog);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorRequestId, setErrorRequestId] = useState<string | undefined>(undefined);

  const abortRef = useRef<AbortController | null>(null);
  const isInitialMountRef = useRef<boolean>(true);

  const fetchMeasurement = useCallback(
    async (overrides?: {
      from?: string;
      to?: string;
      doctorId?: string;
      direction?: string;
      eventType?: string;
      page?: number;
    }) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      const targetFrom = overrides?.from ?? fromDate;
      const targetTo = overrides?.to ?? toDate;
      const targetDoctor = overrides?.doctorId ?? doctorId;
      const targetDirection = overrides?.direction ?? direction;
      const targetEventType = overrides?.eventType ?? eventType;
      const targetPage = overrides?.page ?? page;

      setIsLoading(true);
      setErrorMessage(null);
      setErrorRequestId(undefined);

      const summaryParams = new URLSearchParams({
        from: targetFrom,
        to: targetTo,
      });
      if (targetDoctor !== ALL_VALUE) {
        summaryParams.set("doctorId", targetDoctor);
      }

      const logParams = new URLSearchParams({
        from: targetFrom,
        to: targetTo,
        page: String(targetPage),
        pageSize: "25",
      });
      if (targetDoctor !== ALL_VALUE) logParams.set("doctorId", targetDoctor);
      if (targetDirection !== ALL_VALUE) {
        logParams.set("direction", targetDirection);
      }
      if (targetEventType !== ALL_VALUE) {
        logParams.set("eventType", targetEventType);
      }

      try {
        const [summaryRes, logRes] = await Promise.all([
          fetch(`/api/measurement/summary?${summaryParams.toString()}`, {
            cache: "no-store",
            signal: controller.signal,
          }),
          fetch(`/api/measurement/message-log?${logParams.toString()}`, {
            cache: "no-store",
            signal: controller.signal,
          }),
        ]);

        if (!summaryRes.ok || !logRes.ok) {
          const failed = !summaryRes.ok ? summaryRes : logRes;
          const body = (await failed.json().catch(() => null)) as {
            error?: { message?: string; requestId?: string };
          } | null;
          setErrorMessage(body?.error?.message ?? t("loadError"));
          setErrorRequestId(body?.error?.requestId);
          return;
        }

        const [summaryData, logData] = (await Promise.all([
          summaryRes.json(),
          logRes.json(),
        ])) as [MeasurementSummaryDto, MeasurementMessageLogDto];

        setSummary(summaryData);
        setLog(logData);
      } catch (err) {
        if ((err as { name?: string })?.name === "AbortError") {
          return;
        }
        setErrorMessage(t("loadError"));
      } finally {
        setIsLoading(false);
      }
    },
    [fromDate, toDate, doctorId, direction, eventType, page, t]
  );

  useEffect(() => {
    if (isInitialMountRef.current) {
      isInitialMountRef.current = false;
      return;
    }
    void fetchMeasurement();
    return () => abortRef.current?.abort();
  }, [fetchMeasurement]);

  function applyPreset(nextFrom: string, nextTo: string) {
    setFromDate(nextFrom);
    setToDate(nextTo);
    setPage(1);
  }

  async function handleExportCsv() {
    if (!canExport || isExporting) return;

    setIsExporting(true);
    try {
      const params = new URLSearchParams({
        from: fromDate,
        to: toDate,
      });
      if (doctorId !== ALL_VALUE) params.set("doctorId", doctorId);
      if (direction !== ALL_VALUE) params.set("direction", direction);
      if (eventType !== ALL_VALUE) params.set("eventType", eventType);

      const response = await fetch(
        `/api/measurement/message-log/export?${params.toString()}`,
        { cache: "no-store" }
      );

      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        toast.error(body?.error?.message ?? t("exportError"));
        return;
      }

      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `clinicflow-message-log-${fromDate}-to-${toDate}.csv`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.URL.revokeObjectURL(url);
      toast.success(t("exportSuccess"));
    } catch {
      toast.error(t("exportError"));
    } finally {
      setIsExporting(false);
    }
  }

  function getEventTypeLabel(value: string): string {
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
    if ((knownEvents as readonly string[]).includes(value)) {
      return tDesk(`eventTypes.${value as (typeof knownEvents)[number]}`);
    }
    return value;
  }

  const isSingleDayToday = fromDate === todayCairo && toDate === todayCairo;

  return (
    <div className="flex flex-col gap-6">
      {/* Page Header */}
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold leading-[1.35] text-foreground">
            {t("pageTitle")}
          </h1>
          <p className="text-sm leading-[1.6] text-muted-foreground">
            {t("pageDescription", { clinicName })}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isLoading}
            onClick={() => void fetchMeasurement()}
          >
            <RefreshCw
              data-icon="inline-start"
              className={isLoading ? "animate-spin" : undefined}
              aria-hidden="true"
            />
            {t("refreshButton")}
          </Button>

          {canExport ? (
            <Button
              type="button"
              size="sm"
              disabled={isExporting}
              onClick={() => void handleExportCsv()}
            >
              <Download data-icon="inline-start" aria-hidden="true" />
              {isExporting ? t("exportingButton") : t("exportCsvButton")}
            </Button>
          ) : null}
        </div>
      </header>

      {/* Date Range & Doctor Filter Bar */}
      <Card>
        <CardContent className="flex flex-col gap-4 pt-6">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-muted-foreground">
              {t("presetsLabel")}:
            </span>
            <Button
              type="button"
              size="xs"
              variant={isSingleDayToday ? "default" : "outline"}
              onClick={() => applyPreset(todayCairo, todayCairo)}
            >
              {t("presetToday")}
            </Button>
            <Button
              type="button"
              size="xs"
              variant={
                fromDate === last7FromCairo && toDate === todayCairo
                  ? "default"
                  : "outline"
              }
              onClick={() => applyPreset(last7FromCairo, todayCairo)}
            >
              {t("presetLast7")}
            </Button>
            <Button
              type="button"
              size="xs"
              variant={
                fromDate === last30FromCairo && toDate === todayCairo
                  ? "default"
                  : "outline"
              }
              onClick={() => applyPreset(last30FromCairo, todayCairo)}
            >
              {t("presetLast30")}
            </Button>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="measurement-from">{t("fromDateLabel")}</Label>
              <Input
                id="measurement-from"
                type="date"
                dir="ltr"
                value={fromDate}
                onChange={(event) => {
                  setFromDate(event.target.value);
                  setPage(1);
                }}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="measurement-to">{t("toDateLabel")}</Label>
              <Input
                id="measurement-to"
                type="date"
                dir="ltr"
                value={toDate}
                onChange={(event) => {
                  setToDate(event.target.value);
                  setPage(1);
                }}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="measurement-doctor">{t("doctorFilterLabel")}</Label>
              <Select
                value={doctorId}
                onValueChange={(value) => {
                  setDoctorId(value);
                  setPage(1);
                }}
              >
                <SelectTrigger id="measurement-doctor">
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
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Single-day Today contextual note */}
      {isSingleDayToday ? (
        <Alert>
          <Info className="size-4" aria-hidden="true" />
          <AlertTitle>{t("todayNoteTitle")}</AlertTitle>
          <AlertDescription>{t("todayNoteDescription")}</AlertDescription>
        </Alert>
      ) : null}

      {errorMessage ? (
        <ErrorState
          title={t("errorTitle")}
          description={errorMessage}
          requestId={errorRequestId}
          onRetry={() => void fetchMeasurement()}
        />
      ) : (
        <>
          {/* Reconciliation Cohort Scorecard */}
          <section className="flex flex-col gap-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-lg font-semibold leading-[1.4] text-foreground">
                {t("reconciliationHeading")}
              </h2>
              <p className="text-xs text-muted-foreground">{t("reconciliationNote")}</p>
            </div>

            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Card>
                <CardHeader className="pb-1">
                  <CardDescription>{t("metricSent")}</CardDescription>
                </CardHeader>
                <CardContent>
                  <p className="text-2xl font-semibold tabular-nums text-foreground">
                    {summary.cohort.sent}
                  </p>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-1">
                  <CardDescription>{t("metricConfirmed")}</CardDescription>
                </CardHeader>
                <CardContent className="flex items-baseline justify-between gap-2">
                  <p className="text-2xl font-semibold tabular-nums text-foreground">
                    {summary.cohort.confirmed}
                  </p>
                  <span className="text-xs font-medium tabular-nums text-muted-foreground">
                    <BidiIsolate>
                      {formatPercent(summary.cohort.confirmedRatePercent)}
                    </BidiIsolate>
                  </span>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-1">
                  <CardDescription>{t("metricCancelled")}</CardDescription>
                </CardHeader>
                <CardContent className="flex items-baseline justify-between gap-2">
                  <p className="text-2xl font-semibold tabular-nums text-foreground">
                    {summary.cohort.cancelled}
                  </p>
                  <span className="text-xs font-medium tabular-nums text-muted-foreground">
                    <BidiIsolate>
                      {formatPercent(summary.cohort.cancelledRatePercent)}
                    </BidiIsolate>
                  </span>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-1">
                  <CardDescription>{t("metricNoReply")}</CardDescription>
                </CardHeader>
                <CardContent className="flex items-baseline justify-between gap-2">
                  <p className="text-2xl font-semibold tabular-nums text-foreground">
                    {summary.cohort.noReply}
                  </p>
                  <span className="text-xs font-medium tabular-nums text-muted-foreground">
                    <BidiIsolate>
                      {formatPercent(summary.cohort.noReplyRatePercent)}
                    </BidiIsolate>
                  </span>
                </CardContent>
              </Card>
            </div>
          </section>

          {/* Delivery & Appointment Outcomes Strip */}
          <section className="grid gap-4 md:grid-cols-2">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base font-semibold">
                  {t("deliveryHeading")}
                </CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div>
                  <p className="text-xs text-muted-foreground">
                    {t("metricDeliveredOrRead")}
                  </p>
                  <p className="text-lg font-semibold tabular-nums">
                    {summary.delivery.deliveredOrRead}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">{t("metricRead")}</p>
                  <p className="text-lg font-semibold tabular-nums">
                    {summary.delivery.read}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">{t("metricFailed")}</p>
                  <p className="text-lg font-semibold tabular-nums text-destructive">
                    {summary.delivery.failed}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">{t("metricSkipped")}</p>
                  <p className="text-lg font-semibold tabular-nums">
                    {summary.delivery.skipped}
                  </p>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base font-semibold">
                  {t("appointmentsHeading")}
                </CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div>
                  <p className="text-xs text-muted-foreground">
                    {t("metricTotalAppointments")}
                  </p>
                  <p className="text-lg font-semibold tabular-nums">
                    {summary.appointments.totalAppointments}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">{t("metricSeen")}</p>
                  <p className="text-lg font-semibold tabular-nums">
                    {summary.appointments.seen}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">{t("metricNoShow")}</p>
                  <p className="text-lg font-semibold tabular-nums">
                    {summary.appointments.noShow}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">
                    {t("metricNoShowRate")}
                  </p>
                  <p className="text-lg font-semibold tabular-nums">
                    <BidiIsolate>
                      {formatPercent(summary.appointments.noShowRatePercent)}
                    </BidiIsolate>
                  </p>
                </div>
              </CardContent>
            </Card>
          </section>

          {/* Daily Breakdown Table */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base font-semibold">
                {t("dailyBreakdownHeading")}
              </CardTitle>
              <CardDescription>
                {t("dailyBreakdownDescription", {
                  from: summary.range.from,
                  to: summary.range.to,
                })}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("colDate")}</TableHead>
                    <TableHead className="text-end">{t("metricSent")}</TableHead>
                    <TableHead className="text-end">{t("metricConfirmed")}</TableHead>
                    <TableHead className="text-end">{t("metricCancelled")}</TableHead>
                    <TableHead className="text-end">{t("metricNoReply")}</TableHead>
                    <TableHead className="text-end">{t("metricFailed")}</TableHead>
                    <TableHead className="text-end">{t("metricNoShow")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {summary.dailyBreakdown.map((row) => (
                    <TableRow key={row.dateCairo}>
                      <TableCell className="font-medium tabular-nums">
                        <BidiIsolate>{row.dateCairo}</BidiIsolate>
                      </TableCell>
                      <TableCell className="text-end tabular-nums">
                        {row.sent}
                      </TableCell>
                      <TableCell className="text-end tabular-nums">
                        {row.confirmed}
                      </TableCell>
                      <TableCell className="text-end tabular-nums">
                        {row.cancelled}
                      </TableCell>
                      <TableCell className="text-end tabular-nums">
                        {row.noReply}
                      </TableCell>
                      <TableCell className="text-end tabular-nums">
                        {row.failed}
                      </TableCell>
                      <TableCell className="text-end tabular-nums">
                        {row.noShows}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          {/* Paginated Message Log */}
          <Card>
            <CardHeader className="gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-base font-semibold">
                    {t("messageLogHeading")}
                  </CardTitle>
                  <CardDescription>{t("messageLogDescription")}</CardDescription>
                </div>
                <Badge variant="secondary" className="tabular-nums">
                  {t("totalEventsBadge", { count: log.pagination.total })}
                </Badge>
              </div>

              <div className="grid gap-2.5 sm:grid-cols-2 lg:max-w-lg">
                <Select
                  value={direction}
                  onValueChange={(value) => {
                    setDirection(value);
                    setPage(1);
                  }}
                >
                  <SelectTrigger aria-label={t("directionFilterLabel")}>
                    <SelectValue placeholder={t("allDirections")} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL_VALUE}>{t("allDirections")}</SelectItem>
                    <SelectItem value="OUTBOUND">{t("directionOutbound")}</SelectItem>
                    <SelectItem value="INBOUND">{t("directionInbound")}</SelectItem>
                  </SelectContent>
                </Select>

                <Select
                  value={eventType}
                  onValueChange={(value) => {
                    setEventType(value);
                    setPage(1);
                  }}
                >
                  <SelectTrigger aria-label={t("eventTypeFilterLabel")}>
                    <SelectValue placeholder={t("allEventTypes")} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL_VALUE}>{t("allEventTypes")}</SelectItem>
                    {(
                      [
                        "SENT",
                        "DELIVERED",
                        "READ",
                        "FAILED",
                        "BUTTON_CONFIRM",
                        "BUTTON_CANCEL",
                        "TEXT_REPLY",
                        "STOP_KEYWORD",
                      ] as const
                    ).map((itemType) => (
                      <SelectItem key={itemType} value={itemType}>
                        {getEventTypeLabel(itemType)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </CardHeader>

            <CardContent>
              {log.items.length === 0 ? (
                <EmptyState
                  icon={FileSpreadsheet}
                  title={t("emptyLogTitle")}
                  description={t("emptyLogDescription")}
                />
              ) : (
                <>
                  <div className="hidden md:block">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>{t("colOccurredAt")}</TableHead>
                          <TableHead>{t("colDirection")}</TableHead>
                          <TableHead>{t("colEventType")}</TableHead>
                          <TableHead>{t("colPatient")}</TableHead>
                          <TableHead>{t("colReminderStatus")}</TableHead>
                          <TableHead>{t("colReplyText")}</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {log.items.map((item) => (
                          <TableRow key={item.id}>
                            <TableCell className="whitespace-nowrap text-xs tabular-nums">
                              <CairoTime value={item.occurredAt} mode="dateTime" />
                            </TableCell>
                            <TableCell>
                              <Badge variant="outline" className="text-xs">
                                {item.direction === "INBOUND"
                                  ? t("directionInbound")
                                  : t("directionOutbound")}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-xs font-medium">
                              {getEventTypeLabel(item.eventType)}
                            </TableCell>
                            <TableCell>
                              <div className="flex flex-col gap-0.5">
                                <span className="text-sm font-medium text-foreground">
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
                            </TableCell>
                            <TableCell>
                              {item.reminder ? (
                                <div className="flex flex-col gap-1">
                                  <StatusBadge
                                    tone={getDomainStatusTone(item.reminder.status)}
                                    label={tStatuses(item.reminder.status)}
                                  />
                                  {item.reminder.failureCode ? (
                                    <span className="text-xs text-destructive">
                                      <BidiIsolate>
                                        {item.reminder.failureCode}
                                      </BidiIsolate>
                                    </span>
                                  ) : null}
                                </div>
                              ) : (
                                "—"
                              )}
                            </TableCell>
                            <TableCell className="max-w-xs">
                              {item.replyText ? (
                                <p
                                  dir="auto"
                                  className="truncate text-xs text-foreground"
                                >
                                  {item.replyText}
                                </p>
                              ) : (
                                "—"
                              )}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>

                  <div className="flex flex-col gap-3 md:hidden">
                    {log.items.map((item) => (
                      <div
                        key={item.id}
                        className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3.5 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-foreground">
                            {getEventTypeLabel(item.eventType)}
                          </span>
                          <CairoTime value={item.occurredAt} mode="dateTime" />
                        </div>
                        <div className="flex items-center justify-between gap-2 text-muted-foreground">
                          <span>
                            {item.patient?.fullName ?? tDesk("unknownSender")}
                          </span>
                          <span>
                            {item.patient?.phoneE164 ? (
                              <BidiIsolate>{item.patient.phoneE164}</BidiIsolate>
                            ) : (
                              "—"
                            )}
                          </span>
                        </div>
                        {item.replyText ? (
                          <p
                            dir="auto"
                            className="rounded bg-muted/40 px-2 py-1.5 text-sm text-foreground"
                          >
                            {item.replyText}
                          </p>
                        ) : null}
                      </div>
                    ))}
                  </div>

                  {log.pagination.totalPages > 1 ? (
                    <div className="mt-4 flex items-center justify-between gap-2 border-t border-border pt-4">
                      <span className="text-xs tabular-nums text-muted-foreground">
                        {tDesk("paginationSummary", {
                          page: log.pagination.page,
                          totalPages: log.pagination.totalPages,
                          total: log.pagination.total,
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
                          disabled={page >= log.pagination.totalPages}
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
        </>
      )}
    </div>
  );
}
