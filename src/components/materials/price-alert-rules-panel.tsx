"use client";

import { useCallback, useEffect, useState } from "react";
import type { PriceAlertDirection } from "@prisma/client";
import { Plus, Save, SlidersHorizontal, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ErrorState } from "@/components/shared/error-state";
import { LoadingState } from "@/components/shared/loading-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import type { MaterialDto } from "@/server/services/material.service";
import type {
  ListPriceAlertRulesResult,
  PriceAlertRuleDto,
} from "@/server/services/price-alert-rule.service";

export interface PriceAlertRulesPanelProps {
  materials: MaterialDto[];
  canManageAlerts: boolean;
}

/**
 * Clinic-wide default and per-material price-change alert rule configuration
 * panel rendered inside the Materials Alerts tab for staff with
 * `materials.price.read` (editable when `materials.alerts.manage` is granted).
 */
export function PriceAlertRulesPanel({
  materials,
  canManageAlerts,
}: PriceAlertRulesPanelProps) {
  const t = useTranslations("materials.priceRules");
  const tCommon = useTranslations("common");

  const [clinicDefault, setClinicDefault] = useState<PriceAlertRuleDto | null>(null);
  const [overrides, setOverrides] = useState<PriceAlertRuleDto[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isSavingDefault, setIsSavingDefault] = useState(false);

  // Default rule editor state
  const [defaultDirection, setDefaultDirection] =
    useState<PriceAlertDirection>("INCREASE");
  const [defaultThreshold, setDefaultThreshold] = useState("10");
  const [defaultEnabled, setDefaultEnabled] = useState(true);

  // New material override editor state
  const [overrideMaterialId, setOverrideMaterialId] = useState("");
  const [overrideDirection, setOverrideDirection] =
    useState<PriceAlertDirection>("INCREASE");
  const [overrideThreshold, setOverrideThreshold] = useState("10");
  const [isSavingOverride, setIsSavingOverride] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const loadRules = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const response = await fetch("/api/materials/price-alert-rules", {
        cache: "no-store",
      });
      if (!response.ok) {
        setLoadError(t("errors.loadFailed"));
        return;
      }
      const data = (await response.json()) as ListPriceAlertRulesResult;
      setClinicDefault(data.clinicDefault);
      setOverrides(data.materialOverrides);
      if (data.clinicDefault) {
        setDefaultDirection(data.clinicDefault.direction);
        setDefaultThreshold(String(data.clinicDefault.thresholdPercent));
        setDefaultEnabled(data.clinicDefault.enabled);
      }
    } catch {
      setLoadError(t("errors.loadFailed"));
    } finally {
      setIsLoading(false);
    }
  }, [t]);

  useEffect(() => {
    let cancelled = false;
    async function fetchInitial() {
      try {
        const response = await fetch("/api/materials/price-alert-rules", {
          cache: "no-store",
        });
        if (cancelled) return;
        if (!response.ok) {
          setLoadError(t("errors.loadFailed"));
          return;
        }
        const data = (await response.json()) as ListPriceAlertRulesResult;
        if (cancelled) return;
        setLoadError(null);
        setClinicDefault(data.clinicDefault);
        setOverrides(data.materialOverrides);
        if (data.clinicDefault) {
          setDefaultDirection(data.clinicDefault.direction);
          setDefaultThreshold(String(data.clinicDefault.thresholdPercent));
          setDefaultEnabled(data.clinicDefault.enabled);
        }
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
    void fetchInitial();
    return () => {
      cancelled = true;
    };
  }, [t]);

  async function handleSaveDefault() {
    const parsedThreshold = Number(defaultThreshold);
    if (!Number.isFinite(parsedThreshold) || parsedThreshold <= 0) {
      toast.error(t("validation.threshold"));
      return;
    }

    setIsSavingDefault(true);
    try {
      const response = await fetch("/api/materials/price-alert-rules", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          materialId: null,
          direction: defaultDirection,
          thresholdPercent: parsedThreshold,
          enabled: defaultEnabled,
        }),
      });
      if (!response.ok) {
        toast.error(t("errors.saveFailed"));
        return;
      }
      toast.success(t("toasts.saved"));
      await loadRules();
    } catch {
      toast.error(t("errors.saveFailed"));
    } finally {
      setIsSavingDefault(false);
    }
  }

  async function handleSaveOverride() {
    const parsedThreshold = Number(overrideThreshold);
    if (!overrideMaterialId) {
      toast.error(t("validation.material"));
      return;
    }
    if (!Number.isFinite(parsedThreshold) || parsedThreshold <= 0) {
      toast.error(t("validation.threshold"));
      return;
    }

    setIsSavingOverride(true);
    try {
      const response = await fetch("/api/materials/price-alert-rules", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          materialId: overrideMaterialId,
          direction: overrideDirection,
          thresholdPercent: parsedThreshold,
          enabled: true,
        }),
      });
      if (!response.ok) {
        toast.error(t("errors.saveFailed"));
        return;
      }
      toast.success(t("toasts.overrideSaved"));
      setOverrideMaterialId("");
      setOverrideThreshold("10");
      await loadRules();
    } catch {
      toast.error(t("errors.saveFailed"));
    } finally {
      setIsSavingOverride(false);
    }
  }

  async function handleDeleteRule(ruleId: string) {
    setDeletingId(ruleId);
    try {
      const response = await fetch(`/api/materials/price-alert-rules/${ruleId}`, {
        method: "DELETE",
      });
      if (!response.ok) {
        toast.error(t("errors.deleteFailed"));
        return;
      }
      toast.success(t("toasts.deleted"));
      await loadRules();
    } catch {
      toast.error(t("errors.deleteFailed"));
    } finally {
      setDeletingId(null);
    }
  }

  if (isLoading) {
    return <LoadingState rows={2} />;
  }

  if (loadError) {
    return (
      <ErrorState
        title={t("errors.loadFailed")}
        description={loadError}
        onRetry={() => void loadRules()}
        retryLabel={tCommon("retry")}
      />
    );
  }

  const activeMaterials = materials.filter((m) => m.archivedAt === null);

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center gap-2">
          <SlidersHorizontal className="size-4 text-primary" aria-hidden="true" />
          <CardTitle className="text-base">{t("title")}</CardTitle>
        </div>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        {/* Clinic default rule */}
        <div className="flex flex-col gap-3 rounded-lg border border-border bg-muted/30 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-semibold text-foreground">
              {t("clinicDefaultTitle")}
            </span>
            {clinicDefault ? (
              <Badge variant="outline">
                {clinicDefault.enabled ? t("enabled") : t("disabled")}
              </Badge>
            ) : (
              <Badge variant="outline">{t("notConfigured")}</Badge>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field>
              <FieldLabel htmlFor="default-rule-direction">
                {t("directionLabel")}
              </FieldLabel>
              <Select
                value={defaultDirection}
                disabled={!canManageAlerts}
                onValueChange={(val) => setDefaultDirection(val as PriceAlertDirection)}
              >
                <SelectTrigger id="default-rule-direction">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="INCREASE">{t("directions.INCREASE")}</SelectItem>
                  <SelectItem value="DECREASE">{t("directions.DECREASE")}</SelectItem>
                  <SelectItem value="BOTH">{t("directions.BOTH")}</SelectItem>
                </SelectContent>
              </Select>
            </Field>

            <Field>
              <FieldLabel htmlFor="default-rule-threshold">
                {t("thresholdLabel")}
              </FieldLabel>
              <Input
                id="default-rule-threshold"
                type="number"
                min="0.01"
                max="999.99"
                step="0.5"
                dir="ltr"
                disabled={!canManageAlerts}
                value={defaultThreshold}
                onChange={(e) => setDefaultThreshold(e.target.value)}
              />
            </Field>

            <Field>
              <FieldLabel htmlFor="default-rule-status">{t("statusLabel")}</FieldLabel>
              <Select
                value={defaultEnabled ? "enabled" : "disabled"}
                disabled={!canManageAlerts}
                onValueChange={(val) => setDefaultEnabled(val === "enabled")}
              >
                <SelectTrigger id="default-rule-status">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="enabled">{t("enabled")}</SelectItem>
                  <SelectItem value="disabled">{t("disabled")}</SelectItem>
                </SelectContent>
              </Select>
            </Field>
          </div>

          {canManageAlerts ? (
            <div className="flex justify-end">
              <Button
                type="button"
                size="sm"
                disabled={isSavingDefault}
                onClick={() => void handleSaveDefault()}
              >
                {isSavingDefault ? (
                  <Spinner className="me-1.5" />
                ) : (
                  <Save data-icon="inline-start" aria-hidden="true" />
                )}
                <span>{t("saveDefault")}</span>
              </Button>
            </div>
          ) : null}
        </div>

        {/* Material-specific overrides */}
        <div className="flex flex-col gap-3">
          <h4 className="text-sm font-semibold text-foreground">
            {t("overridesTitle")}
          </h4>

          {overrides.length === 0 ? (
            <p className="text-xs text-muted-foreground">{t("noOverrides")}</p>
          ) : (
            <div className="flex flex-col gap-2">
              {overrides.map((rule) => (
                <div
                  key={rule.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-foreground">
                      {rule.materialName}
                    </span>
                    <Badge variant="outline" className="text-xs tabular-nums">
                      {t(`directions.${rule.direction}`)} ·{" "}
                      <span dir="ltr">{rule.thresholdPercent}%</span>
                    </Badge>
                    {!rule.enabled ? (
                      <Badge variant="outline" className="text-xs">
                        {t("disabled")}
                      </Badge>
                    ) : null}
                  </div>
                  {canManageAlerts ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      disabled={deletingId === rule.id}
                      aria-label={t("deleteOverride")}
                      className="text-destructive hover:text-destructive"
                      onClick={() => void handleDeleteRule(rule.id)}
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" />
                    </Button>
                  ) : null}
                </div>
              ))}
            </div>
          )}

          {canManageAlerts && activeMaterials.length > 0 ? (
            <div className="grid grid-cols-1 items-end gap-2 rounded-lg border border-dashed border-border p-3 sm:grid-cols-4">
              <Field>
                <FieldLabel htmlFor="override-material">
                  {t("materialLabel")}
                </FieldLabel>
                <Select
                  value={overrideMaterialId}
                  onValueChange={setOverrideMaterialId}
                >
                  <SelectTrigger id="override-material">
                    <SelectValue placeholder={t("materialPlaceholder")} />
                  </SelectTrigger>
                  <SelectContent>
                    {activeMaterials.map((mat) => (
                      <SelectItem key={mat.id} value={mat.id}>
                        {mat.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>

              <Field>
                <FieldLabel htmlFor="override-direction">
                  {t("directionLabel")}
                </FieldLabel>
                <Select
                  value={overrideDirection}
                  onValueChange={(val) =>
                    setOverrideDirection(val as PriceAlertDirection)
                  }
                >
                  <SelectTrigger id="override-direction">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="INCREASE">{t("directions.INCREASE")}</SelectItem>
                    <SelectItem value="DECREASE">{t("directions.DECREASE")}</SelectItem>
                    <SelectItem value="BOTH">{t("directions.BOTH")}</SelectItem>
                  </SelectContent>
                </Select>
              </Field>

              <Field>
                <FieldLabel htmlFor="override-threshold">
                  {t("thresholdLabel")}
                </FieldLabel>
                <Input
                  id="override-threshold"
                  type="number"
                  min="0.01"
                  max="999.99"
                  step="0.5"
                  dir="ltr"
                  value={overrideThreshold}
                  onChange={(e) => setOverrideThreshold(e.target.value)}
                />
              </Field>

              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={isSavingOverride}
                onClick={() => void handleSaveOverride()}
              >
                {isSavingOverride ? (
                  <Spinner className="me-1.5" />
                ) : (
                  <Plus data-icon="inline-start" aria-hidden="true" />
                )}
                <span>{t("addOverride")}</span>
              </Button>
            </div>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
