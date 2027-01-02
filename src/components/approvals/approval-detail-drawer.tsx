"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  PhoneCall,
  ShieldCheck,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { BidiIsolate } from "@/components/shared/bidi-isolate";
import { CairoTime } from "@/components/shared/cairo-time";
import { ErrorState } from "@/components/shared/error-state";
import { LoadingState } from "@/components/shared/loading-state";
import { getDomainStatusTone, StatusBadge } from "@/components/shared/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import type { ApprovalRequestDetailDto } from "@/server/services/approval.service";

export interface ApprovalDetailDrawerProps {
  approvalId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canWrite: boolean;
  canChase: boolean;
  onMutated: () => void;
}

/**
 * Logical `side="end"` drawer for viewing live read-time wait metrics, logging
 * today's idempotent chase task, closing an approval (with mandatory reason for
 * `REJECTED`/`ABANDONED`), and reviewing chronological chase history.
 */
export function ApprovalDetailDrawer({
  approvalId,
  open,
  onOpenChange,
  canWrite,
  canChase,
  onMutated,
}: ApprovalDetailDrawerProps) {
  const t = useTranslations("approvals");
  const [detail, setDetail] = useState<ApprovalRequestDetailDto | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Chase form state
  const [chaseChannel, setChaseChannel] = useState("");
  const [contactedPerson, setContactedPerson] = useState("");
  const [chaseReference, setChaseReference] = useState("");
  const [chaseOutcome, setChaseOutcome] = useState("");
  const [markCompleted, setMarkCompleted] = useState(true);
  const [isSavingChase, setIsSavingChase] = useState(false);

  // Close form state
  const [closeStatus, setCloseStatus] = useState<"APPROVED" | "REJECTED" | "ABANDONED">(
    "APPROVED"
  );
  const [closeReason, setCloseReason] = useState("");
  const [closeError, setCloseError] = useState<string | null>(null);
  const [isClosing, setIsClosing] = useState(false);

  const loadDetail = useCallback(async () => {
    if (!approvalId) return;
    setIsLoading(true);
    setLoadError(null);
    try {
      const response = await fetch(`/api/approval-requests/${approvalId}`, {
        cache: "no-store",
      });
      if (!response.ok) {
        throw new Error(t("errors.loadFailed"));
      }
      const data = (await response.json()) as ApprovalRequestDetailDto;
      setDetail(data);
      setChaseChannel(data.todayChaseTask?.channel ?? data.insurerContactChannel);
      setContactedPerson(data.todayChaseTask?.contactedPerson ?? "");
      setChaseReference(
        data.todayChaseTask?.insurerReference ?? data.insurerReference ?? ""
      );
      setChaseOutcome(data.todayChaseTask?.outcome ?? "");
      setMarkCompleted(true);
      setCloseStatus("APPROVED");
      setCloseReason("");
      setCloseError(null);
    } catch {
      setLoadError(t("errors.loadFailed"));
    } finally {
      setIsLoading(false);
    }
  }, [approvalId, t]);

  useEffect(() => {
    if (!open || !approvalId) return;
    let cancelled = false;

    async function fetchDetail() {
      try {
        const response = await fetch(`/api/approval-requests/${approvalId}`, {
          cache: "no-store",
        });
        if (!response.ok) {
          throw new Error(t("errors.loadFailed"));
        }
        const data = (await response.json()) as ApprovalRequestDetailDto;
        if (cancelled) return;
        setDetail(data);
        setLoadError(null);
        setChaseChannel(data.todayChaseTask?.channel ?? data.insurerContactChannel);
        setContactedPerson(data.todayChaseTask?.contactedPerson ?? "");
        setChaseReference(
          data.todayChaseTask?.insurerReference ?? data.insurerReference ?? ""
        );
        setChaseOutcome(data.todayChaseTask?.outcome ?? "");
        setMarkCompleted(true);
        setCloseStatus("APPROVED");
        setCloseReason("");
        setCloseError(null);
      } catch {
        if (!cancelled) {
          setLoadError(t("errors.loadFailed"));
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    }

    void fetchDetail();
    return () => {
      cancelled = true;
    };
  }, [open, approvalId, t]);

  const isOpenApproval =
    detail !== null && (detail.status === "REQUESTED" || detail.status === "CHASING");

  async function handleSaveChase(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!detail || isSavingChase) return;

    setIsSavingChase(true);
    try {
      const response = await fetch(`/api/approval-requests/${detail.id}/chase`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channel: chaseChannel.trim() || null,
          contactedPerson: contactedPerson.trim() || null,
          insurerReference: chaseReference.trim() || null,
          outcome: chaseOutcome.trim() || null,
          markCompleted,
        }),
      });

      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        toast.error(body?.error?.message ?? t("errors.saveFailed"));
        return;
      }

      const payload = (await response.json()) as {
        approval: ApprovalRequestDetailDto;
      };
      setDetail(payload.approval);
      toast.success(t("toasts.chaseSaved"));
      onMutated();
    } catch {
      toast.error(t("errors.saveFailed"));
    } finally {
      setIsSavingChase(false);
    }
  }

  async function handleCloseApproval(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!detail || isClosing) return;

    const trimmedReason = closeReason.trim();
    if (
      (closeStatus === "REJECTED" || closeStatus === "ABANDONED") &&
      trimmedReason.length === 0
    ) {
      setCloseError(t("drawer.closeReasonRequired"));
      return;
    }

    setCloseError(null);
    setIsClosing(true);
    try {
      const response = await fetch(`/api/approval-requests/${detail.id}/close`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: closeStatus,
          closeReason: trimmedReason.length > 0 ? trimmedReason : null,
        }),
      });

      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        const message = body?.error?.message ?? t("errors.saveFailed");
        setCloseError(message);
        toast.error(message);
        return;
      }

      const updated = (await response.json()) as ApprovalRequestDetailDto;
      setDetail(updated);
      toast.success(t("toasts.approvalClosed"));
      onMutated();
    } catch {
      toast.error(t("errors.saveFailed"));
    } finally {
      setIsClosing(false);
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="end"
        className="flex w-full flex-col gap-0 overflow-y-auto sm:max-w-xl"
      >
        <SheetHeader className="border-b border-border pb-4 text-start">
          <div className="flex flex-wrap items-center justify-between gap-2 pe-6">
            <SheetTitle>{t("drawer.title")}</SheetTitle>
            {detail ? (
              <StatusBadge
                tone={getDomainStatusTone(detail.status)}
                label={t(`statuses.${detail.status}`)}
              />
            ) : null}
          </div>
          {detail ? (
            <SheetDescription className="flex flex-wrap items-center gap-2 text-start">
              <span className="font-medium text-foreground">{detail.patientName}</span>
              <span>·</span>
              <span>{detail.insurerName}</span>
              <span>·</span>
              <Badge variant="outline" className="font-mono text-xs">
                <BidiIsolate>{detail.serviceCode}</BidiIsolate>
              </Badge>
            </SheetDescription>
          ) : (
            <SheetDescription>{t("zeroClinicalNotice")}</SheetDescription>
          )}
        </SheetHeader>

        <div className="flex flex-1 flex-col gap-6 p-4">
          {isLoading ? (
            <LoadingState rows={4} />
          ) : loadError ? (
            <ErrorState
              title={t("errors.loadFailed")}
              description={loadError}
              onRetry={() => void loadDetail()}
            />
          ) : detail ? (
            <>
              {/* Live read-time wait metrics */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-lg border border-border bg-muted/40 p-3">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                    <Clock className="size-3.5" aria-hidden="true" />
                    <span>{t("drawer.hoursWaiting")}</span>
                  </div>
                  <div className="mt-1 flex items-baseline gap-2">
                    <span
                      className={`text-xl font-semibold tabular-nums ${
                        detail.isOverdue
                          ? "text-[var(--status-destructive-fg)]"
                          : "text-foreground"
                      }`}
                    >
                      {t("summary.hoursValue", { hours: detail.hoursWaiting })}
                    </span>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {detail.isOverdue
                        ? t("table.overdueBy", { hours: detail.overdueByHours })
                        : t("table.promisedHours", {
                            hours: detail.promisedTurnaroundHours,
                          })}
                    </span>
                  </div>
                </div>

                <div className="rounded-lg border border-border bg-muted/40 p-3">
                  <div className="text-xs font-medium text-muted-foreground">
                    {t("drawer.requestedAt")}
                  </div>
                  <div className="mt-1 text-sm font-medium text-foreground">
                    <CairoTime value={detail.requestedAt} mode="dateTime" />
                  </div>
                  <div className="mt-1 text-xs text-muted-foreground">
                    {t("drawer.dueAt")}:{" "}
                    <CairoTime value={detail.dueAt} mode="dateTime" />
                  </div>
                </div>
              </div>

              {/* Insurer contact & reference */}
              <div className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-muted-foreground">
                    {t("table.contactChannel")}
                  </span>
                  <span className="font-medium text-foreground">
                    <BidiIsolate>{detail.insurerContactChannel}</BidiIsolate>
                  </span>
                </div>
                {detail.insurerReference ? (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-medium text-muted-foreground">
                      {t("drawer.insurerReference")}
                    </span>
                    <span className="font-mono text-xs text-foreground">
                      <BidiIsolate>{detail.insurerReference}</BidiIsolate>
                    </span>
                  </div>
                ) : null}
                {detail.insurerPortalUrl ? (
                  <div className="flex items-center justify-end pt-1">
                    <Button asChild variant="outline" size="xs">
                      <a
                        href={detail.insurerPortalUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <ExternalLink className="size-3.5" aria-hidden="true" />
                        <span>{t("actions.openPortal")}</span>
                      </a>
                    </Button>
                  </div>
                ) : null}
                {detail.closedAt ? (
                  <>
                    <Separator />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-medium text-muted-foreground">
                        {t("drawer.closedAt")}
                      </span>
                      <CairoTime value={detail.closedAt} mode="dateTime" />
                    </div>
                    {detail.closeReason ? (
                      <div className="flex flex-col gap-1">
                        <span className="text-xs font-medium text-muted-foreground">
                          {t("drawer.closeReason")}
                        </span>
                        <p className="text-xs text-foreground">{detail.closeReason}</p>
                      </div>
                    ) : null}
                  </>
                ) : null}
              </div>

              {/* Log today's chase form (open approvals only) */}
              {isOpenApproval && canChase ? (
                <form
                  onSubmit={handleSaveChase}
                  className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4"
                >
                  <div className="flex flex-col gap-1">
                    <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                      <PhoneCall className="size-4 text-primary" aria-hidden="true" />
                      <span>{t("drawer.logChaseTitle")}</span>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {t("drawer.logChaseDescription")}
                    </p>
                  </div>

                  <FieldGroup>
                    <Field>
                      <FieldLabel htmlFor="chase-channel">
                        {t("drawer.channelLabel")}
                      </FieldLabel>
                      <Input
                        id="chase-channel"
                        value={chaseChannel}
                        onChange={(e) => setChaseChannel(e.target.value)}
                      />
                    </Field>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <Field>
                        <FieldLabel htmlFor="chase-contacted">
                          {t("drawer.contactedPersonLabel")}
                        </FieldLabel>
                        <Input
                          id="chase-contacted"
                          value={contactedPerson}
                          onChange={(e) => setContactedPerson(e.target.value)}
                        />
                      </Field>

                      <Field>
                        <FieldLabel htmlFor="chase-reference">
                          {t("drawer.referenceLabel")}
                        </FieldLabel>
                        <Input
                          id="chase-reference"
                          value={chaseReference}
                          onChange={(e) => setChaseReference(e.target.value)}
                        />
                      </Field>
                    </div>

                    <Field>
                      <FieldLabel htmlFor="chase-outcome">
                        {t("drawer.outcomeLabel")}
                      </FieldLabel>
                      <Textarea
                        id="chase-outcome"
                        rows={2}
                        placeholder={t("drawer.outcomePlaceholder")}
                        value={chaseOutcome}
                        onChange={(e) => setChaseOutcome(e.target.value)}
                      />
                    </Field>

                    <label className="flex items-center gap-2 text-xs text-foreground">
                      <input
                        type="checkbox"
                        className="size-4 rounded border-input accent-primary"
                        checked={markCompleted}
                        onChange={(e) => setMarkCompleted(e.target.checked)}
                      />
                      <span>{t("drawer.markCompletedLabel")}</span>
                    </label>
                  </FieldGroup>

                  <div className="flex justify-end">
                    <Button type="submit" size="sm" disabled={isSavingChase}>
                      {isSavingChase
                        ? t("drawer.submittingChase")
                        : t("drawer.submitChase")}
                    </Button>
                  </div>
                </form>
              ) : null}

              {/* Close approval form (open approvals only) */}
              {isOpenApproval && canWrite ? (
                <form
                  onSubmit={handleCloseApproval}
                  className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4"
                >
                  <div className="flex flex-col gap-1">
                    <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                      <CheckCircle2
                        className="size-4 text-primary"
                        aria-hidden="true"
                      />
                      <span>{t("drawer.closeTitle")}</span>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {t("drawer.closeDescription")}
                    </p>
                  </div>

                  <FieldGroup>
                    <Field>
                      <FieldLabel htmlFor="close-status">
                        {t("drawer.closeStatusLabel")}
                      </FieldLabel>
                      <Select
                        value={closeStatus}
                        onValueChange={(value) => {
                          setCloseStatus(
                            value as "APPROVED" | "REJECTED" | "ABANDONED"
                          );
                          setCloseError(null);
                        }}
                      >
                        <SelectTrigger id="close-status">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="APPROVED">
                            {t("statuses.APPROVED")}
                          </SelectItem>
                          <SelectItem value="REJECTED">
                            {t("statuses.REJECTED")}
                          </SelectItem>
                          <SelectItem value="ABANDONED">
                            {t("statuses.ABANDONED")}
                          </SelectItem>
                        </SelectContent>
                      </Select>
                    </Field>

                    <Field data-invalid={closeError ? "true" : undefined}>
                      <FieldLabel htmlFor="close-reason">
                        {t("drawer.closeReasonLabel")}
                      </FieldLabel>
                      <Textarea
                        id="close-reason"
                        rows={2}
                        aria-invalid={closeError ? "true" : undefined}
                        placeholder={t("drawer.closeReasonPlaceholder")}
                        value={closeReason}
                        onChange={(e) => {
                          setCloseReason(e.target.value);
                          setCloseError(null);
                        }}
                      />
                      {closeError ? (
                        <FieldError>{closeError}</FieldError>
                      ) : (
                        <FieldDescription>
                          {t("drawer.closeDescription")}
                        </FieldDescription>
                      )}
                    </Field>
                  </FieldGroup>

                  <div className="flex justify-end">
                    <Button
                      type="submit"
                      size="sm"
                      variant={closeStatus === "APPROVED" ? "default" : "destructive"}
                      disabled={isClosing}
                    >
                      {isClosing
                        ? t("drawer.submittingClose")
                        : t("drawer.submitClose")}
                    </Button>
                  </div>
                </form>
              ) : null}

              {/* Chronological chase history */}
              <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-foreground">
                    {t("drawer.historyTitle")}
                  </h3>
                  <Badge variant="secondary" className="tabular-nums">
                    {detail.chaseTasks.length}
                  </Badge>
                </div>

                {detail.chaseTasks.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                    {t("drawer.historyEmpty")}
                  </p>
                ) : (
                  <ul className="flex flex-col gap-2">
                    {detail.chaseTasks.map((task) => (
                      <li
                        key={task.id}
                        className="flex flex-col gap-1.5 rounded-lg border border-border bg-card p-3 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-foreground tabular-nums">
                            <BidiIsolate>{task.chaseDate}</BidiIsolate>
                          </span>
                          <StatusBadge
                            tone={getDomainStatusTone(task.status)}
                            label={t(`chaseTaskStatuses.${task.status}`)}
                          />
                        </div>
                        {task.channel ? (
                          <div className="text-muted-foreground">
                            <BidiIsolate>{task.channel}</BidiIsolate>
                          </div>
                        ) : null}
                        {task.contactedPerson ? (
                          <div className="text-foreground">
                            {t("drawer.contactedLabel", {
                              person: task.contactedPerson,
                            })}
                          </div>
                        ) : null}
                        {task.insurerReference ? (
                          <div className="font-mono text-muted-foreground">
                            {t("drawer.referenceInline", {
                              reference: task.insurerReference,
                            })}
                          </div>
                        ) : null}
                        {task.outcome ? (
                          <p className="text-foreground">{task.outcome}</p>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="flex items-start gap-2 rounded-lg border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
                <ShieldCheck
                  className="mt-0.5 size-4 shrink-0 text-primary"
                  aria-hidden="true"
                />
                <span>{t("zeroClinicalNotice")}</span>
              </div>
            </>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
