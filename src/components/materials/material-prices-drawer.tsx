"use client";

import { useCallback, useEffect, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  ArrowDownRight,
  ArrowUpRight,
  Info,
  Minus,
  Plus,
  RefreshCw,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { EgpAmount } from "@/components/shared/egp-amount";
import { EmptyState } from "@/components/shared/empty-state";
import { ErrorState } from "@/components/shared/error-state";
import { LoadingState } from "@/components/shared/loading-state";
import { PriceObservationDisplay } from "@/components/shared/price-observation-display";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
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
import { Textarea } from "@/components/ui/textarea";
import type { MaterialDto } from "@/server/services/material.service";
import type {
  LatestSupplierPriceDto,
  ListMaterialPriceHistoryResult,
  PriceObservationDto,
  RecordPriceObservationResult,
} from "@/server/services/price-observation.service";
import type {
  ListSuppliersResult,
  SupplierDto,
} from "@/server/services/supplier.service";

export interface MaterialPricesDrawerProps {
  material: MaterialDto | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canWritePrices: boolean;
  defaultCurrency: string;
  onPriceRecorded?: () => void;
}

const MAJOR_AMOUNT_RE = /^\d+(\.\d{1,2})?$/;

/**
 * Converts a validated decimal major-unit amount string (e.g. `"250.50"`) into
 * integer minor units (`25050`) using pure string/integer math so floating
 * point rounding errors never occur.
 */
function parseMajorToMinorUnits(value: string): number | null {
  const trimmed = value.trim();
  if (!MAJOR_AMOUNT_RE.test(trimmed)) {
    return null;
  }
  const [wholePart = "0", fracPart = ""] = trimmed.split(".");
  const whole = Number.parseInt(wholePart, 10);
  const paddedFrac = fracPart.padEnd(2, "0");
  const minor = Number.parseInt(paddedFrac, 10);
  if (!Number.isSafeInteger(whole) || !Number.isSafeInteger(minor)) {
    return null;
  }
  const total = whole * 100 + minor;
  return Number.isSafeInteger(total) ? total : null;
}

/**
 * Returns today's calendar date (`YYYY-MM-DD`) in `Africa/Cairo`.
 */
function getTodayCairoIso(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());

  const year = parts.find((p) => p.type === "year")?.value ?? "2027";
  const month = parts.find((p) => p.type === "month")?.value ?? "01";
  const day = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${year}-${month}-${day}`;
}

const priceFormSchema = z.object({
  supplierId: z.string().min(1),
  amountMajor: z
    .string()
    .trim()
    .min(1)
    .refine((val) => parseMajorToMinorUnits(val) !== null),
  currencyCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/),
  quantityPriced: z
    .string()
    .trim()
    .refine((val) => {
      const n = Number(val);
      return Number.isFinite(n) && n > 0;
    }),
  unitPriced: z.string().trim().min(1).max(80),
  observedAt: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/),
  sourceType: z.enum(["INVOICE", "QUOTE", "RECEIPT", "OTHER"]),
  sourceReference: z.string().trim().min(1).max(200),
  notes: z.string().trim().max(500).optional(),
});

type PriceFormValues = z.infer<typeof priceFormSchema>;

/**
 * Logical end-side Sheet displaying a material's latest recorded price per
 * supplier (with zero market averages), an inline form to record a new
 * observation, and chronological price history newest first.
 */
export function MaterialPricesDrawer({
  material,
  open,
  onOpenChange,
  canWritePrices,
  defaultCurrency,
  onPriceRecorded,
}: MaterialPricesDrawerProps) {
  const t = useTranslations("materials");
  const tPrices = useTranslations("materials.prices");
  const tCommon = useTranslations("common");

  const [latestBySupplier, setLatestBySupplier] = useState<LatestSupplierPriceDto[]>(
    []
  );
  const [observations, setObservations] = useState<PriceObservationDto[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierDto[]>([]);
  const [supplierFilter, setSupplierFilter] = useState<string>("__all__");
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const form = useForm<PriceFormValues>({
    resolver: zodResolver(priceFormSchema),
    defaultValues: {
      supplierId: "",
      amountMajor: "",
      currencyCode: defaultCurrency || "EGP",
      quantityPriced: "1",
      unitPriced: material ? t(`units.${material.unit}`) : "",
      observedAt: getTodayCairoIso(),
      sourceType: "INVOICE",
      sourceReference: "",
      notes: "",
    },
  });

  const loadPriceHistory = useCallback(
    async (materialId: string, targetPage: number, filterSupplierId: string) => {
      setIsLoading(true);
      setLoadError(null);
      try {
        const params = new URLSearchParams({
          page: String(targetPage),
          pageSize: "15",
        });
        if (filterSupplierId !== "__all__") {
          params.set("supplierId", filterSupplierId);
        }

        const response = await fetch(
          `/api/materials/${materialId}/prices?${params.toString()}`,
          { cache: "no-store" }
        );
        if (!response.ok) {
          const payload = (await response.json().catch(() => null)) as {
            error?: { message?: string };
          } | null;
          setLoadError(payload?.error?.message ?? tPrices("errors.loadFailed"));
          return;
        }

        const data = (await response.json()) as ListMaterialPriceHistoryResult;
        setLatestBySupplier(data.latestBySupplier);
        setObservations(data.items);
        setPage(data.pagination.page);
        setTotalPages(data.pagination.totalPages);
        setTotalCount(data.pagination.totalCount);
      } catch {
        setLoadError(tPrices("errors.loadFailed"));
      } finally {
        setIsLoading(false);
      }
    },
    [tPrices]
  );

  useEffect(() => {
    if (!open || !material) return;
    let cancelled = false;
    const materialId = material.id;

    async function fetchInitial() {
      try {
        const params = new URLSearchParams({
          page: "1",
          pageSize: "15",
        });
        if (supplierFilter !== "__all__") {
          params.set("supplierId", supplierFilter);
        }

        const [pricesRes, suppliersRes] = await Promise.all([
          fetch(`/api/materials/${materialId}/prices?${params.toString()}`, {
            cache: "no-store",
          }),
          canWritePrices
            ? fetch("/api/suppliers?includeArchived=false&page=1&pageSize=100", {
                cache: "no-store",
              })
            : Promise.resolve(null),
        ]);

        if (cancelled) return;

        if (!pricesRes.ok) {
          const payload = (await pricesRes.json().catch(() => null)) as {
            error?: { message?: string };
          } | null;
          setLoadError(payload?.error?.message ?? tPrices("errors.loadFailed"));
        } else {
          const data = (await pricesRes.json()) as ListMaterialPriceHistoryResult;
          setLoadError(null);
          setLatestBySupplier(data.latestBySupplier);
          setObservations(data.items);
          setPage(data.pagination.page);
          setTotalPages(data.pagination.totalPages);
          setTotalCount(data.pagination.totalCount);
        }

        if (suppliersRes && suppliersRes.ok) {
          const supData = (await suppliersRes.json()) as ListSuppliersResult;
          setSuppliers(supData.items);
        }
      } catch {
        if (!cancelled) {
          setLoadError(tPrices("errors.loadFailed"));
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    }

    void fetchInitial();
    return () => {
      cancelled = true;
    };
  }, [open, material, supplierFilter, canWritePrices, tPrices]);

  async function onSubmit(values: PriceFormValues) {
    if (!material) return;
    const unitPriceMinor = parseMajorToMinorUnits(values.amountMajor);
    if (unitPriceMinor === null) {
      form.setError("amountMajor", { message: tPrices("validation.amount") });
      return;
    }

    setServerError(null);
    try {
      const response = await fetch(`/api/materials/${material.id}/prices`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          supplierId: values.supplierId,
          unitPriceMinor,
          currencyCode: values.currencyCode.toUpperCase(),
          quantityPriced: Number(values.quantityPriced),
          unitPriced: values.unitPriced.trim(),
          observedAt: values.observedAt,
          sourceType: values.sourceType,
          sourceReference: values.sourceReference.trim(),
          notes: values.notes?.trim() || null,
        }),
      });

      const payload = (await response.json().catch(() => null)) as
        RecordPriceObservationResult | { error: { message?: string } } | null;

      if (!response.ok || !payload || !("observation" in payload)) {
        const errorMessage =
          payload && "error" in payload ? payload.error?.message : undefined;
        setServerError(errorMessage ?? tPrices("errors.saveFailed"));
        return;
      }

      if (payload.deduplicated) {
        toast.info(tPrices("toasts.deduplicated"));
      } else if (payload.alertTriggered) {
        toast.warning(tPrices("toasts.recordedWithAlert"));
      } else {
        toast.success(tPrices("toasts.recorded"));
      }

      form.reset({
        supplierId: values.supplierId,
        amountMajor: "",
        currencyCode: defaultCurrency || "EGP",
        quantityPriced: "1",
        unitPriced: t(`units.${material.unit}`),
        observedAt: getTodayCairoIso(),
        sourceType: "INVOICE",
        sourceReference: "",
        notes: "",
      });
      setShowForm(false);
      await loadPriceHistory(material.id, 1, supplierFilter);
      onPriceRecorded?.();
    } catch {
      setServerError(tPrices("errors.saveFailed"));
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="end"
        className="flex w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl"
      >
        <SheetHeader className="border-b border-border px-6 py-4 text-start">
          <div className="flex items-start justify-between gap-3 pe-6">
            <div className="flex flex-col gap-1">
              <SheetTitle className="text-lg">
                {material ? material.name : tPrices("drawerTitle")}
              </SheetTitle>
              <SheetDescription>{tPrices("drawerSubtitle")}</SheetDescription>
            </div>
            {canWritePrices && material && material.archivedAt === null ? (
              <Button
                type="button"
                size="sm"
                variant={showForm ? "outline" : "default"}
                onClick={() => {
                  setServerError(null);
                  setShowForm((prev) => !prev);
                }}
              >
                <Plus data-icon="inline-start" aria-hidden="true" />
                <span>{tPrices("actions.recordPrice")}</span>
              </Button>
            ) : null}
          </div>
        </SheetHeader>

        <div className="flex flex-1 flex-col gap-5 overflow-y-auto px-6 py-5">
          {/* No market averages guardrail banner */}
          <Alert>
            <Info className="size-4" aria-hidden="true" />
            <AlertDescription className="text-xs">
              {tPrices("noMarketAverageNotice")}
            </AlertDescription>
          </Alert>

          {/* Inline Record Price Observation Form */}
          {showForm && canWritePrices && material && material.archivedAt === null ? (
            <Card className="border-primary/30 bg-accent/20">
              <CardContent className="p-4">
                <form
                  onSubmit={form.handleSubmit(onSubmit)}
                  className="flex flex-col gap-4"
                  noValidate
                >
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-foreground">
                      {tPrices("form.title")}
                    </h3>
                  </div>

                  {serverError ? (
                    <Alert variant="destructive">
                      <AlertDescription>{serverError}</AlertDescription>
                    </Alert>
                  ) : null}

                  <FieldGroup className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Field data-invalid={Boolean(form.formState.errors.supplierId)}>
                      <FieldLabel htmlFor="price-supplier">
                        {tPrices("form.supplierLabel")}
                      </FieldLabel>
                      <Controller
                        control={form.control}
                        name="supplierId"
                        render={({ field }) => (
                          <Select value={field.value} onValueChange={field.onChange}>
                            <SelectTrigger
                              id="price-supplier"
                              aria-invalid={Boolean(form.formState.errors.supplierId)}
                            >
                              <SelectValue
                                placeholder={tPrices("form.supplierPlaceholder")}
                              />
                            </SelectTrigger>
                            <SelectContent>
                              {suppliers.map((sup) => (
                                <SelectItem key={sup.id} value={sup.id}>
                                  {sup.name}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        )}
                      />
                      {form.formState.errors.supplierId ? (
                        <FieldError>{tPrices("validation.supplier")}</FieldError>
                      ) : null}
                    </Field>

                    <Field data-invalid={Boolean(form.formState.errors.amountMajor)}>
                      <FieldLabel htmlFor="price-amount">
                        {tPrices("form.amountLabel")}
                      </FieldLabel>
                      <div className="flex gap-2">
                        <Input
                          id="price-amount"
                          type="text"
                          inputMode="decimal"
                          dir="ltr"
                          placeholder="250.00"
                          aria-invalid={Boolean(form.formState.errors.amountMajor)}
                          {...form.register("amountMajor")}
                        />
                        <Input
                          aria-label={tPrices("form.currencyLabel")}
                          dir="ltr"
                          maxLength={3}
                          className="w-20 uppercase"
                          {...form.register("currencyCode")}
                        />
                      </div>
                      {form.formState.errors.amountMajor ? (
                        <FieldError>{tPrices("validation.amount")}</FieldError>
                      ) : null}
                    </Field>

                    <Field data-invalid={Boolean(form.formState.errors.quantityPriced)}>
                      <FieldLabel htmlFor="price-qty">
                        {tPrices("form.quantityLabel")}
                      </FieldLabel>
                      <Input
                        id="price-qty"
                        type="text"
                        inputMode="decimal"
                        dir="ltr"
                        aria-invalid={Boolean(form.formState.errors.quantityPriced)}
                        {...form.register("quantityPriced")}
                      />
                      {form.formState.errors.quantityPriced ? (
                        <FieldError>{tPrices("validation.quantity")}</FieldError>
                      ) : null}
                    </Field>

                    <Field data-invalid={Boolean(form.formState.errors.unitPriced)}>
                      <FieldLabel htmlFor="price-unit">
                        {tPrices("form.unitPricedLabel")}
                      </FieldLabel>
                      <Input
                        id="price-unit"
                        placeholder={tPrices("form.unitPricedPlaceholder")}
                        aria-invalid={Boolean(form.formState.errors.unitPriced)}
                        {...form.register("unitPriced")}
                      />
                      {form.formState.errors.unitPriced ? (
                        <FieldError>{tPrices("validation.unitPriced")}</FieldError>
                      ) : null}
                    </Field>

                    <Field data-invalid={Boolean(form.formState.errors.observedAt)}>
                      <FieldLabel htmlFor="price-observed-at">
                        {tPrices("form.observedAtLabel")}
                      </FieldLabel>
                      <Input
                        id="price-observed-at"
                        type="date"
                        dir="ltr"
                        aria-invalid={Boolean(form.formState.errors.observedAt)}
                        {...form.register("observedAt")}
                      />
                      {form.formState.errors.observedAt ? (
                        <FieldError>{tPrices("validation.observedAt")}</FieldError>
                      ) : null}
                    </Field>

                    <Field data-invalid={Boolean(form.formState.errors.sourceType)}>
                      <FieldLabel htmlFor="price-source-type">
                        {tPrices("form.sourceTypeLabel")}
                      </FieldLabel>
                      <Controller
                        control={form.control}
                        name="sourceType"
                        render={({ field }) => (
                          <Select value={field.value} onValueChange={field.onChange}>
                            <SelectTrigger
                              id="price-source-type"
                              aria-invalid={Boolean(form.formState.errors.sourceType)}
                            >
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="INVOICE">
                                {tPrices("sourceTypes.INVOICE")}
                              </SelectItem>
                              <SelectItem value="QUOTE">
                                {tPrices("sourceTypes.QUOTE")}
                              </SelectItem>
                              <SelectItem value="RECEIPT">
                                {tPrices("sourceTypes.RECEIPT")}
                              </SelectItem>
                              <SelectItem value="OTHER">
                                {tPrices("sourceTypes.OTHER")}
                              </SelectItem>
                            </SelectContent>
                          </Select>
                        )}
                      />
                    </Field>

                    <Field
                      className="sm:col-span-2"
                      data-invalid={Boolean(form.formState.errors.sourceReference)}
                    >
                      <FieldLabel htmlFor="price-source-ref">
                        {tPrices("form.sourceReferenceLabel")}
                      </FieldLabel>
                      <Input
                        id="price-source-ref"
                        placeholder={tPrices("form.sourceReferencePlaceholder")}
                        aria-invalid={Boolean(form.formState.errors.sourceReference)}
                        {...form.register("sourceReference")}
                      />
                      <FieldDescription>
                        {tPrices("form.sourceReferenceHint")}
                      </FieldDescription>
                      {form.formState.errors.sourceReference ? (
                        <FieldError>{tPrices("validation.sourceReference")}</FieldError>
                      ) : null}
                    </Field>

                    <Field className="sm:col-span-2">
                      <FieldLabel htmlFor="price-notes">
                        {tPrices("form.notesLabel")}
                      </FieldLabel>
                      <Textarea
                        id="price-notes"
                        rows={2}
                        placeholder={tPrices("form.notesPlaceholder")}
                        {...form.register("notes")}
                      />
                    </Field>
                  </FieldGroup>

                  <div className="flex items-center justify-end gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setShowForm(false)}
                    >
                      {tCommon("cancel")}
                    </Button>
                    <Button
                      type="submit"
                      size="sm"
                      disabled={form.formState.isSubmitting}
                    >
                      {form.formState.isSubmitting ? (
                        <Spinner className="me-1.5" />
                      ) : null}
                      <span>{tPrices("actions.saveObservation")}</span>
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          ) : null}

          {isLoading && observations.length === 0 ? (
            <LoadingState rows={3} />
          ) : loadError ? (
            <ErrorState
              title={tPrices("errors.loadFailed")}
              description={loadError}
              onRetry={() =>
                material && void loadPriceHistory(material.id, page, supplierFilter)
              }
              retryLabel={tCommon("retry")}
            />
          ) : (
            <>
              {/* Latest price per supplier (strictly independent, zero averages) */}
              {latestBySupplier.length > 0 ? (
                <section className="flex flex-col gap-2.5">
                  <h3 className="text-sm font-semibold text-foreground">
                    {tPrices("latestBySupplierTitle")}
                  </h3>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {latestBySupplier.map((entry) => (
                      <Card
                        key={`${entry.supplierId}:${entry.currencyCode}`}
                        className="border-border"
                      >
                        <CardContent className="flex flex-col gap-2 p-3.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-sm font-semibold text-foreground">
                              {entry.supplierName}
                            </span>
                            <PriceDeltaBadge
                              observation={entry.observation}
                              tPrices={tPrices}
                            />
                          </div>
                          <PriceObservationDisplay
                            unitPriceMinor={entry.observation.unitPriceMinor}
                            currencyCode={entry.observation.currencyCode}
                            quantityPriced={entry.observation.quantityPriced}
                            unitPriced={entry.observation.unitPriced}
                            observedAt={entry.observation.observedAt}
                            observedAgeDays={entry.observation.observedAgeDays}
                            sourceType={entry.observation.sourceType}
                            sourceReference={entry.observation.sourceReference}
                          />
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                </section>
              ) : null}

              {/* Chronological price history, newest first */}
              <section className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-foreground">
                    {tPrices("historyTitle", { count: totalCount })}
                  </h3>
                  <div className="flex items-center gap-2">
                    {latestBySupplier.length > 1 ? (
                      <Select
                        value={supplierFilter}
                        onValueChange={(value) => {
                          setSupplierFilter(value);
                          setPage(1);
                        }}
                      >
                        <SelectTrigger className="h-8 w-44 text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__all__">
                            {tPrices("allSuppliers")}
                          </SelectItem>
                          {latestBySupplier.map((entry) => (
                            <SelectItem key={entry.supplierId} value={entry.supplierId}>
                              {entry.supplierName}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : null}
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label={t("actions.refresh")}
                      onClick={() =>
                        material &&
                        void loadPriceHistory(material.id, page, supplierFilter)
                      }
                    >
                      <RefreshCw className="size-3.5" aria-hidden="true" />
                    </Button>
                  </div>
                </div>

                {observations.length === 0 ? (
                  <EmptyState
                    title={tPrices("emptyTitle")}
                    description={tPrices("emptyDescription")}
                  />
                ) : (
                  <div className="flex flex-col gap-2.5">
                    {observations.map((obs) => (
                      <div
                        key={obs.id}
                        className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-sm font-medium text-foreground">
                            {obs.supplierName}
                          </span>
                          <PriceDeltaBadge observation={obs} tPrices={tPrices} />
                        </div>

                        <PriceObservationDisplay
                          unitPriceMinor={obs.unitPriceMinor}
                          currencyCode={obs.currencyCode}
                          quantityPriced={obs.quantityPriced}
                          unitPriced={obs.unitPriced}
                          observedAt={obs.observedAt}
                          observedAgeDays={obs.observedAgeDays}
                          sourceType={obs.sourceType}
                          sourceReference={obs.sourceReference}
                        />

                        {obs.notes ? (
                          <p className="text-xs text-muted-foreground">{obs.notes}</p>
                        ) : null}

                        <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                          <span>
                            {tPrices("recordedBy", {
                              name: obs.createdByDisplayName,
                            })}
                          </span>
                          {obs.comparison ? (
                            <span className="tabular-nums">
                              {tPrices("priorDeltaLabel")}{" "}
                              <EgpAmount
                                amountMinor={obs.comparison.absoluteChangeMinor}
                                currency={obs.currencyCode}
                                className="text-[11px]"
                              />
                            </span>
                          ) : (
                            <span>{tPrices("firstObservation")}</span>
                          )}
                        </div>
                      </div>
                    ))}

                    {totalPages > 1 ? (
                      <div className="flex items-center justify-between border-t border-border pt-3">
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {t("table.pageSummary", { page, totalPages })}
                        </span>
                        <div className="flex items-center gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            disabled={page <= 1 || isLoading}
                            onClick={() =>
                              material &&
                              void loadPriceHistory(
                                material.id,
                                Math.max(1, page - 1),
                                supplierFilter
                              )
                            }
                          >
                            {t("actions.previousPage")}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            disabled={page >= totalPages || isLoading}
                            onClick={() =>
                              material &&
                              void loadPriceHistory(
                                material.id,
                                Math.min(totalPages, page + 1),
                                supplierFilter
                              )
                            }
                          >
                            {t("actions.nextPage")}
                          </Button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function PriceDeltaBadge({
  observation,
  tPrices,
}: {
  observation: PriceObservationDto;
  tPrices: ReturnType<typeof useTranslations>;
}) {
  const { comparison } = observation;
  if (!comparison) {
    return (
      <Badge variant="outline" className="text-[11px]">
        {tPrices("delta.baseline")}
      </Badge>
    );
  }

  if (comparison.percentageUnavailableReason === "PRIOR_PRICE_ZERO") {
    return (
      <Badge
        variant="outline"
        className="border-[var(--status-neutral-border)] bg-[var(--status-neutral-bg)] text-[11px] text-[var(--status-neutral-fg)] tabular-nums"
      >
        {tPrices("delta.percentUnavailable")}
      </Badge>
    );
  }

  const pct = comparison.percentageChange ?? 0;
  if (pct > 0) {
    return (
      <Badge
        variant="outline"
        className="gap-0.5 border-[var(--status-destructive-border)] bg-[var(--status-destructive-bg)] text-[11px] text-[var(--status-destructive-fg)] tabular-nums"
      >
        <ArrowUpRight className="size-3" aria-hidden="true" />
        <span dir="ltr">+{pct.toFixed(2)}%</span>
      </Badge>
    );
  }

  if (pct < 0) {
    return (
      <Badge
        variant="outline"
        className="gap-0.5 border-[var(--status-success-border)] bg-[var(--status-success-bg)] text-[11px] text-[var(--status-success-fg)] tabular-nums"
      >
        <ArrowDownRight className="size-3" aria-hidden="true" />
        <span dir="ltr">{pct.toFixed(2)}%</span>
      </Badge>
    );
  }

  return (
    <Badge
      variant="outline"
      className="gap-0.5 border-[var(--status-neutral-border)] bg-[var(--status-neutral-bg)] text-[11px] text-[var(--status-neutral-fg)] tabular-nums"
    >
      <Minus className="size-3" aria-hidden="true" />
      <span dir="ltr">0%</span>
    </Badge>
  );
}
