"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Clock, MessageSquareText, RefreshCw, Send } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { BidiIsolate } from "@/components/shared/bidi-isolate";
import { CairoTime } from "@/components/shared/cairo-time";
import { DirectionalIcon } from "@/components/shared/directional-icon";
import { ErrorState } from "@/components/shared/error-state";
import { LoadingState } from "@/components/shared/loading-state";
import { getDomainStatusTone, StatusBadge } from "@/components/shared/status-badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import type { ReminderStatus } from "@prisma/client";
import type { DeskAppointmentItemDto } from "@/server/services/desk.service";

interface ReminderPreviewResponse {
  templateName: string;
  templateVersion: string;
  language: "AR" | "EN";
  bodyText: string;
  buttons: Array<{ id: string; label: string }>;
  eligible: boolean;
  skipReason: string | null;
}

interface ReminderHistoryRow {
  id: string;
  status: ReminderStatus;
  templateName: string;
  templateVersion: string;
  language: "AR" | "EN";
  scheduledFor: string;
  sentAt: string | null;
  isManualResend: boolean;
  failureCode: string | null;
  skipReason: string | null;
  attemptCount: number;
  createdAt: string;
}

interface MessageEventHistoryRow {
  id: string;
  direction: "OUTBOUND" | "INBOUND";
  eventType: string;
  replyText: string | null;
  occurredAt: string;
}

interface ReminderHistoryResponse {
  reminders: ReminderHistoryRow[];
  events: MessageEventHistoryRow[];
}

export interface ReminderDrawerProps {
  appointment: DeskAppointmentItemDto | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canSendReminder: boolean;
  serverClockOffsetMs: number;
  onResendComplete: () => void;
}

function formatCountdown(totalSeconds: number): string {
  const clamped = Math.max(0, Math.ceil(totalSeconds));
  const minutes = Math.floor(clamped / 60);
  const seconds = clamped % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

/**
 * Logical end-side slide-over drawer showing the WhatsApp template preview,
 * delivery history, inbound events, and rate-limited manual resend action for
 * a single appointment on the Reception Desk.
 */
export function ReminderDrawer({
  appointment,
  open,
  onOpenChange,
  canSendReminder,
  serverClockOffsetMs,
  onResendComplete,
}: ReminderDrawerProps) {
  const tDesk = useTranslations("desk");
  const tCommon = useTranslations("common");
  const tStatuses = useTranslations("common.statuses");

  const [preview, setPreview] = useState<ReminderPreviewResponse | null>(null);
  const [history, setHistory] = useState<ReminderHistoryResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorRequestId, setErrorRequestId] = useState<string | undefined>(undefined);
  const [isResending, setIsResending] = useState(false);
  const [overrideCooldown, setOverrideCooldown] = useState<{
    appointmentId: string;
    untilMs: number;
  } | null>(null);
  const [nowTickMs, setNowTickMs] = useState(() => Date.now());

  const appointmentId = appointment?.id ?? null;

  const loadDrawerData = useCallback(
    async (signal?: AbortSignal) => {
      if (!appointmentId) return;
      setIsLoading(true);
      setErrorMessage(null);
      setErrorRequestId(undefined);

      try {
        const [previewRes, historyRes] = await Promise.all([
          fetch(`/api/appointments/${appointmentId}/reminders/preview`, {
            cache: "no-store",
            signal,
          }),
          fetch(`/api/appointments/${appointmentId}/reminders`, {
            cache: "no-store",
            signal,
          }),
        ]);

        if (!previewRes.ok || !historyRes.ok) {
          const failed = !previewRes.ok ? previewRes : historyRes;
          const body = (await failed.json().catch(() => null)) as {
            error?: { message?: string; requestId?: string };
          } | null;
          setErrorMessage(body?.error?.message ?? tDesk("drawerLoadError"));
          setErrorRequestId(body?.error?.requestId);
          return;
        }

        const [previewJson, historyJson] = (await Promise.all([
          previewRes.json(),
          historyRes.json(),
        ])) as [ReminderPreviewResponse, ReminderHistoryResponse];

        setPreview(previewJson);
        setHistory(historyJson);
      } catch (err) {
        if ((err as { name?: string })?.name === "AbortError") {
          return;
        }
        setErrorMessage(tDesk("drawerLoadError"));
      } finally {
        setIsLoading(false);
      }
    },
    [appointmentId, tDesk]
  );

  useEffect(() => {
    if (!open || !appointmentId) {
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void loadDrawerData(controller.signal);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [open, appointmentId, loadDrawerData]);

  // Compute active cooldown anchored to server clock offset.
  const overrideCooldownUntilMs =
    overrideCooldown && overrideCooldown.appointmentId === appointmentId
      ? overrideCooldown.untilMs
      : null;
  const serverCooldownMs = appointment?.resendAvailableAt
    ? Date.parse(appointment.resendAvailableAt)
    : null;
  const effectiveCooldownUntilMs =
    overrideCooldownUntilMs !== null && serverCooldownMs !== null
      ? Math.max(overrideCooldownUntilMs, serverCooldownMs)
      : (overrideCooldownUntilMs ?? serverCooldownMs);

  const currentServerNowMs = nowTickMs + serverClockOffsetMs;
  const cooldownRemainingSeconds =
    effectiveCooldownUntilMs !== null
      ? Math.max(0, Math.ceil((effectiveCooldownUntilMs - currentServerNowMs) / 1000))
      : 0;

  // Tick every second while the drawer is open and a cooldown is active.
  useEffect(() => {
    if (!open || cooldownRemainingSeconds <= 0) {
      return;
    }
    const timer = window.setInterval(() => {
      setNowTickMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [open, cooldownRemainingSeconds]);

  const isClosedAppointment =
    appointment?.status === "CANCELLED" ||
    appointment?.status === "NO_SHOW" ||
    appointment?.status === "SEEN";

  const isPastAppointment = appointment
    ? Date.parse(appointment.startsAt) <= currentServerNowMs
    : true;

  const canTriggerResend =
    canSendReminder &&
    Boolean(appointment) &&
    Boolean(preview?.eligible) &&
    !isClosedAppointment &&
    !isPastAppointment &&
    cooldownRemainingSeconds === 0 &&
    !isResending;

  async function handleManualResend() {
    if (!appointment || !canTriggerResend) return;

    setIsResending(true);
    try {
      const response = await fetch(
        `/api/appointments/${appointment.id}/reminders/resend`,
        {
          method: "POST",
          cache: "no-store",
        }
      );

      if (response.status === 429) {
        const retryAfterRaw = response.headers.get("retry-after");
        const retrySeconds = retryAfterRaw ? Number.parseInt(retryAfterRaw, 10) : 3600;
        const safeSeconds =
          Number.isFinite(retrySeconds) && retrySeconds > 0 ? retrySeconds : 3600;
        setOverrideCooldown({
          appointmentId: appointment.id,
          untilMs: Date.now() + serverClockOffsetMs + safeSeconds * 1000,
        });
        setNowTickMs(Date.now());
        toast.error(
          tDesk("resendCooldownToast", {
            countdown: formatCountdown(safeSeconds),
          })
        );
        return;
      }

      if (response.status === 409) {
        const body = (await response.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        toast.error(body?.error?.message ?? tDesk("resendConflictToast"));
        await loadDrawerData();
        onResendComplete();
        return;
      }

      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        toast.error(body?.error?.message ?? tDesk("resendGenericError"));
        return;
      }

      const body = (await response.json()) as {
        status?: "SENT" | "FAILED";
        reminder?: { failureCode?: string | null };
      };

      // Spec 0006 AC-5: Explicitly inspect HTTP 201 status === "FAILED" so
      // provider rejections surface as an error toast instead of false success.
      if (body.status === "FAILED") {
        toast.error(
          tDesk("resendFailedToast", {
            code: body.reminder?.failureCode ?? "PROVIDER_ERROR",
          })
        );
      } else {
        toast.success(tDesk("resendSuccessToast"));
      }

      setOverrideCooldown({
        appointmentId: appointment.id,
        untilMs: Date.now() + serverClockOffsetMs + 60 * 60 * 1000,
      });
      setNowTickMs(Date.now());
      await loadDrawerData();
      onResendComplete();
    } catch {
      toast.error(tDesk("resendGenericError"));
    } finally {
      setIsResending(false);
    }
  }

  function getSkipReasonLabel(reason: string): string {
    const knownKeys = [
      "PATIENT_ANONYMIZED",
      "PATIENT_ARCHIVED",
      "OPTED_OUT",
      "PHONE_TOMBSTONED",
      "PHONE_MISSING",
      "APPOINTMENT_CANCELLED",
    ] as const;
    if ((knownKeys as readonly string[]).includes(reason)) {
      return tDesk(`skipReasons.${reason as (typeof knownKeys)[number]}`);
    }
    return reason;
  }

  function getEventTypeLabel(eventType: string): string {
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
    return eventType;
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="end"
        closeLabel={tCommon("close")}
        className="w-full overflow-y-auto sm:max-w-lg"
      >
        <SheetHeader className="border-b border-border pb-4">
          <SheetTitle className="flex flex-wrap items-center gap-2 pe-8">
            <span>{appointment?.patient.fullName ?? tDesk("drawerTitle")}</span>
            {appointment ? (
              <StatusBadge
                tone={getDomainStatusTone(appointment.status)}
                label={tStatuses(appointment.status)}
              />
            ) : null}
          </SheetTitle>
          {appointment ? (
            <SheetDescription className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
              <span>
                <CairoTime value={appointment.startsAt} mode="dateTime" />
              </span>
              <span>
                {appointment.patient.phoneE164 ? (
                  <BidiIsolate>{appointment.patient.phoneE164}</BidiIsolate>
                ) : (
                  "—"
                )}
              </span>
              {appointment.doctor ? (
                <span>{appointment.doctor.displayName}</span>
              ) : null}
            </SheetDescription>
          ) : null}
        </SheetHeader>

        <div className="flex flex-col gap-5 px-4 pb-6">
          {isLoading ? (
            <LoadingState label={tDesk("drawerLoading")} variant="skeleton" />
          ) : errorMessage ? (
            <ErrorState
              title={tDesk("drawerErrorTitle")}
              description={errorMessage}
              requestId={errorRequestId}
              onRetry={() => void loadDrawerData()}
            />
          ) : (
            <>
              {/* Template Preview Section */}
              <section className="flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-foreground">
                    {tDesk("drawerPreviewHeading")}
                  </h3>
                  {preview ? (
                    <Badge variant="outline" className="text-xs">
                      <BidiIsolate>
                        {preview.templateName} · {preview.templateVersion} (
                        {preview.language})
                      </BidiIsolate>
                    </Badge>
                  ) : null}
                </div>

                {preview && !preview.eligible && preview.skipReason ? (
                  <Alert variant="destructive">
                    <AlertTriangle className="size-4" aria-hidden="true" />
                    <AlertTitle>{tDesk("drawerIneligibleTitle")}</AlertTitle>
                    <AlertDescription>
                      {getSkipReasonLabel(preview.skipReason)}
                    </AlertDescription>
                  </Alert>
                ) : null}

                {preview ? (
                  <div className="flex flex-col gap-3 rounded-lg border border-border bg-muted/40 p-3.5">
                    <p
                      dir="auto"
                      className="whitespace-pre-wrap text-sm leading-[1.6] text-foreground"
                    >
                      {preview.bodyText}
                    </p>
                    <div className="flex flex-wrap gap-2 border-t border-border pt-2.5">
                      {preview.buttons.map((button) => (
                        <Badge key={button.id} variant="secondary">
                          {button.label}
                        </Badge>
                      ))}
                    </div>
                  </div>
                ) : null}

                {/* Manual Resend Action */}
                {canSendReminder ? (
                  <div className="flex flex-col gap-2">
                    <Button
                      type="button"
                      onClick={() => void handleManualResend()}
                      disabled={!canTriggerResend}
                      className="w-full"
                    >
                      {isResending ? (
                        <RefreshCw
                          data-icon="inline-start"
                          className="animate-spin"
                          aria-hidden="true"
                        />
                      ) : (
                        <DirectionalIcon icon={Send} data-icon="inline-start" />
                      )}
                      {isResending
                        ? tDesk("resendingButton")
                        : cooldownRemainingSeconds > 0
                          ? tDesk("resendCooldownButton", {
                              countdown: formatCountdown(cooldownRemainingSeconds),
                            })
                          : tDesk("resendButton")}
                    </Button>
                    {isClosedAppointment ? (
                      <p className="text-xs text-muted-foreground">
                        {tDesk("resendClosedAppointmentHint")}
                      </p>
                    ) : isPastAppointment ? (
                      <p className="text-xs text-muted-foreground">
                        {tDesk("resendPastAppointmentHint")}
                      </p>
                    ) : cooldownRemainingSeconds > 0 ? (
                      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <Clock className="size-3.5 shrink-0" aria-hidden="true" />
                        <span>
                          {tDesk("resendCooldownHint", {
                            countdown: formatCountdown(cooldownRemainingSeconds),
                          })}
                        </span>
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </section>

              <Separator />

              {/* Delivery History Section */}
              <section className="flex flex-col gap-3">
                <h3 className="text-sm font-semibold text-foreground">
                  {tDesk("drawerHistoryHeading")}
                </h3>
                {history && history.reminders.length > 0 ? (
                  <ul className="flex flex-col gap-2.5">
                    {history.reminders.map((rem) => (
                      <li
                        key={rem.id}
                        className="flex flex-col gap-1.5 rounded-lg border border-border bg-card p-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <StatusBadge
                              tone={getDomainStatusTone(rem.status)}
                              label={tStatuses(rem.status)}
                            />
                            {rem.isManualResend ? (
                              <Badge variant="outline" className="text-xs">
                                {tDesk("manualResendBadge")}
                              </Badge>
                            ) : null}
                          </div>
                          <span className="text-xs text-muted-foreground">
                            <CairoTime
                              value={rem.sentAt ?? rem.scheduledFor}
                              mode="dateTime"
                            />
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                          <span className="tabular-nums">
                            {tDesk("attemptsCount", {
                              count: rem.attemptCount,
                            })}
                          </span>
                          {rem.failureCode ? (
                            <span className="font-medium text-destructive">
                              {tDesk("failureCodeLabel")}:{" "}
                              <BidiIsolate>{rem.failureCode}</BidiIsolate>
                            </span>
                          ) : null}
                          {rem.skipReason ? (
                            <span>{getSkipReasonLabel(rem.skipReason)}</span>
                          ) : null}
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    {tDesk("drawerNoReminders")}
                  </p>
                )}
              </section>

              <Separator />

              {/* Message Events Timeline */}
              <section className="flex flex-col gap-3">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                  <MessageSquareText
                    className="size-4 text-primary"
                    aria-hidden="true"
                  />
                  <span>{tDesk("drawerEventsHeading")}</span>
                </h3>
                {history && history.events.length > 0 ? (
                  <ul className="flex flex-col gap-2">
                    {history.events.map((ev) => (
                      <li
                        key={ev.id}
                        className="flex flex-col gap-1 rounded-md border border-border bg-muted/30 p-2.5 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-foreground">
                            {getEventTypeLabel(ev.eventType)}
                          </span>
                          <span className="text-muted-foreground">
                            <CairoTime value={ev.occurredAt} mode="dateTime" />
                          </span>
                        </div>
                        {ev.replyText ? (
                          <p
                            dir="auto"
                            className="rounded bg-background px-2 py-1 text-sm text-foreground"
                          >
                            {ev.replyText}
                          </p>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    {tDesk("drawerNoEvents")}
                  </p>
                )}
              </section>
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
