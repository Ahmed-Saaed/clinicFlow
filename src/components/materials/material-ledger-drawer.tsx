"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, ArrowDownRight, ArrowUpRight, RefreshCw } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { CairoTime } from "@/components/shared/cairo-time";
import { EmptyState } from "@/components/shared/empty-state";
import { ErrorState } from "@/components/shared/error-state";
import { LoadingState } from "@/components/shared/loading-state";
import { Alert, AlertDescription } from "@/components/ui/alert";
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
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import type { MaterialDto } from "@/server/services/material.service";
import type {
  ListStockMovementsResult,
  StockMovementDto,
} from "@/server/services/stock-ledger.service";

type MovementTypeOption = "PURCHASE_IN" | "USE_OUT" | "WASTE" | "COUNT_CORRECTION";

export interface MaterialLedgerDrawerProps {
  material: MaterialDto | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canWrite: boolean;
  allowNegativeStock: boolean;
  onMaterialUpdated: (updated: MaterialDto) => void;
}

/**
 * Logical end-side Sheet displaying a material's live on-hand balance,
 * Record Stock Movement form, and paginated append-only movement ledger.
 */
export function MaterialLedgerDrawer({
  material,
  open,
  onOpenChange,
  canWrite,
  allowNegativeStock,
  onMaterialUpdated,
}: MaterialLedgerDrawerProps) {
  const t = useTranslations("materials");
  const tCommon = useTranslations("common");

  const [currentMaterial, setCurrentMaterial] = useState<MaterialDto | null>(material);
  const [movements, setMovements] = useState<StockMovementDto[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Record Movement form state
  const [movementType, setMovementType] = useState<MovementTypeOption>("USE_OUT");
  const [quantityInput, setQuantityInput] = useState("1");
  const [reason, setReason] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const fetchMovements = useCallback(
    async (materialId: string, targetPage: number) => {
      setIsLoading(true);
      setLoadError(null);
      try {
        const response = await fetch(
          `/api/materials/${materialId}/movements?page=${targetPage}&pageSize=15`,
          { cache: "no-store" }
        );
        if (!response.ok) {
          throw new Error("LOAD_FAILED");
        }
        const data = (await response.json()) as ListStockMovementsResult;
        setCurrentMaterial(data.material);
        setMovements(data.items);
        setTotalPages(data.pagination.totalPages);
        setTotalCount(data.pagination.totalCount);
      } catch {
        setLoadError(t("toasts.loadError"));
      } finally {
        setIsLoading(false);
      }
    },
    [t]
  );

  useEffect(() => {
    if (!open || !material?.id) {
      return;
    }
    let cancelled = false;
    const materialId = material.id;
    async function load() {
      try {
        const response = await fetch(
          `/api/materials/${materialId}/movements?page=${page}&pageSize=15`,
          { cache: "no-store" }
        );
        if (!response.ok) {
          throw new Error("LOAD_FAILED");
        }
        const data = (await response.json()) as ListStockMovementsResult;
        if (cancelled) return;
        setCurrentMaterial(data.material);
        setMovements(data.items);
        setTotalPages(data.pagination.totalPages);
        setTotalCount(data.pagination.totalCount);
        setLoadError(null);
      } catch {
        if (!cancelled) {
          setLoadError(t("toasts.loadError"));
        }
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [open, material?.id, page, t]);

  // Compute signed quantity delta from user input and movement type.
  const parsedRawNumber = Number.parseInt(quantityInput, 10);
  const isValidInt =
    !Number.isNaN(parsedRawNumber) &&
    Number.isInteger(parsedRawNumber) &&
    parsedRawNumber !== 0;

  let computedDelta: number | null = null;
  if (isValidInt) {
    if (movementType === "PURCHASE_IN") {
      computedDelta = Math.abs(parsedRawNumber);
    } else if (movementType === "USE_OUT" || movementType === "WASTE") {
      computedDelta = -Math.abs(parsedRawNumber);
    } else {
      computedDelta = parsedRawNumber;
    }
  }

  const previewNextOnHand =
    currentMaterial && computedDelta !== null
      ? currentMaterial.onHandQuantity + computedDelta
      : null;

  async function handleRecordMovement(event: React.FormEvent) {
    event.preventDefault();
    if (!currentMaterial || !canWrite || currentMaterial.archivedAt !== null) {
      return;
    }

    setFormError(null);

    if (computedDelta === null) {
      setFormError(t("ledger.quantityCorrectionHint"));
      return;
    }

    const trimmedReason = reason.trim();
    if (trimmedReason.length === 0) {
      setFormError(t("ledger.reasonLabel"));
      return;
    }

    setIsSubmitting(true);
    try {
      const response = await fetch(`/api/materials/${currentMaterial.id}/movements`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          movementType,
          quantityDelta: computedDelta,
          reason: trimmedReason,
        }),
      });

      const payload = (await response.json()) as {
        material?: MaterialDto;
        lowStockAlertCreated?: boolean;
        error?: { code?: string; message?: string };
      };

      if (!response.ok || !payload.material) {
        setFormError(payload.error?.message ?? t("toasts.actionError"));
        return;
      }

      setCurrentMaterial(payload.material);
      onMaterialUpdated(payload.material);
      setReason("");
      setQuantityInput("1");
      toast.success(
        payload.lowStockAlertCreated
          ? t("toasts.movementRecordedLowStock")
          : t("toasts.movementRecorded")
      );
      setPage(1);
      await fetchMovements(currentMaterial.id, 1);
    } catch {
      setFormError(t("toasts.actionError"));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="end"
        className="flex w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-xl"
      >
        <SheetHeader className="border-b border-border px-6 py-4">
          <SheetTitle className="flex flex-wrap items-center gap-2 text-lg">
            <span>{currentMaterial?.name ?? t("ledger.title")}</span>
            {currentMaterial ? (
              <Badge variant="secondary" className="text-xs font-medium">
                {t(`units.${currentMaterial.unit}`)}
              </Badge>
            ) : null}
          </SheetTitle>
          <SheetDescription>{t("ledger.description")}</SheetDescription>
        </SheetHeader>

        <div className="flex-1 overflow-y-auto px-6 py-5">
          {currentMaterial ? (
            <div className="flex flex-col gap-6">
              {/* Balance summary */}
              <div className="grid grid-cols-2 gap-3 rounded-lg border border-border bg-muted/40 p-4">
                <div className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-muted-foreground">
                    {t("ledger.currentOnHand")}
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="text-2xl font-semibold text-foreground tabular-nums">
                      {currentMaterial.onHandQuantity}
                    </span>
                    {currentMaterial.onHandQuantity < 0 ? (
                      <Badge
                        variant="outline"
                        className="border-[var(--status-destructive-border)] bg-[var(--status-destructive-bg)] text-[var(--status-destructive-fg)]"
                      >
                        {t("badges.negativeStock")}
                      </Badge>
                    ) : currentMaterial.isLowStock ? (
                      <Badge
                        variant="outline"
                        className="border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] text-[var(--status-warning-fg)]"
                      >
                        {t("badges.lowStock")}
                      </Badge>
                    ) : null}
                  </div>
                </div>

                <div className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-muted-foreground">
                    {t("ledger.effectiveThreshold")}
                  </span>
                  <span className="text-2xl font-semibold text-foreground tabular-nums">
                    {currentMaterial.effectiveThreshold}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {allowNegativeStock
                      ? t("ledger.negativeStockAllowedNote")
                      : t("ledger.negativeStockBlockedNote")}
                  </span>
                </div>
              </div>

              {/* Record Movement Form */}
              {currentMaterial.archivedAt !== null ? (
                <Alert>
                  <AlertTriangle className="size-4" aria-hidden="true" />
                  <AlertDescription>{t("ledger.archivedNotice")}</AlertDescription>
                </Alert>
              ) : canWrite ? (
                <form
                  onSubmit={handleRecordMovement}
                  className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4"
                >
                  <h3 className="text-sm font-semibold text-foreground">
                    {t("ledger.formTitle")}
                  </h3>

                  <FieldGroup className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <Field>
                      <FieldLabel htmlFor="movement-type">
                        {t("ledger.movementTypeLabel")}
                      </FieldLabel>
                      <Select
                        value={movementType}
                        onValueChange={(value) =>
                          setMovementType(value as MovementTypeOption)
                        }
                      >
                        <SelectTrigger id="movement-type">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="PURCHASE_IN">
                            {t("ledger.types.PURCHASE_IN")}
                          </SelectItem>
                          <SelectItem value="USE_OUT">
                            {t("ledger.types.USE_OUT")}
                          </SelectItem>
                          <SelectItem value="WASTE">
                            {t("ledger.types.WASTE")}
                          </SelectItem>
                          <SelectItem value="COUNT_CORRECTION">
                            {t("ledger.types.COUNT_CORRECTION")}
                          </SelectItem>
                        </SelectContent>
                      </Select>
                    </Field>

                    <Field data-invalid={Boolean(formError) || undefined}>
                      <FieldLabel htmlFor="movement-quantity">
                        {t("ledger.quantityLabel")}
                      </FieldLabel>
                      <Input
                        id="movement-quantity"
                        type="number"
                        step={1}
                        min={movementType === "COUNT_CORRECTION" ? undefined : 1}
                        value={quantityInput}
                        onChange={(e) => setQuantityInput(e.target.value)}
                        className="tabular-nums"
                        required
                      />
                      <FieldDescription>
                        {movementType === "COUNT_CORRECTION"
                          ? t("ledger.quantityCorrectionHint")
                          : t("ledger.quantityUnsignedHint")}
                      </FieldDescription>
                    </Field>
                  </FieldGroup>

                  <Field data-invalid={Boolean(formError) || undefined}>
                    <FieldLabel htmlFor="movement-reason">
                      {t("ledger.reasonLabel")}
                    </FieldLabel>
                    <Input
                      id="movement-reason"
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      placeholder={t("ledger.reasonPlaceholder")}
                      maxLength={300}
                      required
                    />
                    {formError ? <FieldError>{formError}</FieldError> : null}
                  </Field>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    {previewNextOnHand !== null ? (
                      <span
                        className={`text-xs font-medium tabular-nums ${
                          previewNextOnHand < 0
                            ? "text-[var(--status-destructive-fg)]"
                            : "text-muted-foreground"
                        }`}
                      >
                        {t("ledger.resultingPreview", {
                          next: previewNextOnHand,
                        })}
                      </span>
                    ) : (
                      <span />
                    )}
                    <Button type="submit" size="sm" disabled={isSubmitting}>
                      {isSubmitting ? <Spinner className="size-3.5" /> : null}
                      <span>
                        {isSubmitting
                          ? t("ledger.submittingMovement")
                          : t("ledger.submitMovement")}
                      </span>
                    </Button>
                  </div>
                </form>
              ) : null}

              {/* Append-only Movement Ledger */}
              <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-foreground">
                    {t("ledger.historyTitle")}
                  </h3>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    disabled={isLoading}
                    onClick={() => void fetchMovements(currentMaterial.id, page)}
                  >
                    <RefreshCw className="size-3.5" aria-hidden="true" />
                    <span>{t("actions.refresh")}</span>
                  </Button>
                </div>

                {isLoading && movements.length === 0 ? (
                  <LoadingState rows={3} />
                ) : loadError ? (
                  <ErrorState
                    title={t("toasts.loadError")}
                    description={loadError}
                    onRetry={() => void fetchMovements(currentMaterial.id, page)}
                    retryLabel={tCommon("retry")}
                  />
                ) : movements.length === 0 ? (
                  <EmptyState
                    title={t("ledger.emptyHistoryTitle")}
                    description={t("ledger.emptyHistoryDescription")}
                  />
                ) : (
                  <div className="flex flex-col gap-2">
                    {movements.map((item) => {
                      const isPositive = item.quantityDelta > 0;
                      return (
                        <div
                          key={item.id}
                          className="flex flex-col gap-1.5 rounded-lg border border-border bg-card p-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <Badge
                                variant="outline"
                                className={
                                  isPositive
                                    ? "border-[var(--status-success-border)] bg-[var(--status-success-bg)] text-[var(--status-success-fg)]"
                                    : "border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] text-[var(--status-warning-fg)]"
                                }
                              >
                                {isPositive ? (
                                  <ArrowUpRight
                                    className="me-1 size-3"
                                    aria-hidden="true"
                                  />
                                ) : (
                                  <ArrowDownRight
                                    className="me-1 size-3"
                                    aria-hidden="true"
                                  />
                                )}
                                {t(`ledger.types.${item.movementType}`)}
                              </Badge>
                              <span
                                className={`text-sm font-semibold tabular-nums ${
                                  isPositive
                                    ? "text-[var(--status-success-fg)]"
                                    : "text-[var(--status-destructive-fg)]"
                                }`}
                              >
                                {isPositive
                                  ? `+${item.quantityDelta}`
                                  : item.quantityDelta}
                              </span>
                              {item.negativeStockFlag ? (
                                <Badge
                                  variant="outline"
                                  className="border-[var(--status-destructive-border)] bg-[var(--status-destructive-bg)] text-[var(--status-destructive-fg)]"
                                >
                                  {t("badges.negativeStock")}
                                </Badge>
                              ) : null}
                            </div>

                            <span className="text-xs font-medium text-foreground tabular-nums">
                              {t("ledger.resultingLabel", {
                                count: item.resultingOnHand,
                              })}
                            </span>
                          </div>

                          <p className="text-sm text-foreground">{item.reason}</p>

                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                            <span>
                              {t("ledger.recordedBy", {
                                actor: item.actorDisplayName,
                              })}
                            </span>
                            <CairoTime value={item.occurredAt} mode="dateTime" />
                          </div>
                        </div>
                      );
                    })}

                    {totalPages > 1 ? (
                      <div className="flex items-center justify-between gap-2 pt-2">
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {t("table.pageSummary", {
                            page,
                            totalPages,
                            totalCount,
                          })}
                        </span>
                        <div className="flex items-center gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            disabled={page <= 1 || isLoading}
                            onClick={() => setPage((p) => Math.max(1, p - 1))}
                          >
                            {t("actions.previousPage")}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            disabled={page >= totalPages || isLoading}
                            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                          >
                            {t("actions.nextPage")}
                          </Button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                )}
              </div>
            </div>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
