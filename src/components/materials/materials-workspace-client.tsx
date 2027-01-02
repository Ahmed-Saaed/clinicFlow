"use client";

import { useCallback, useEffect, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  Bell,
  BookOpen,
  Check,
  CheckCheck,
  Package,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Tag,
  Trash2,
  Truck,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import type { PriceSourceType } from "@prisma/client";
import { MaterialLedgerDrawer } from "@/components/materials/material-ledger-drawer";
import { MaterialPricesDrawer } from "@/components/materials/material-prices-drawer";
import { PriceAlertRulesPanel } from "@/components/materials/price-alert-rules-panel";
import { BidiIsolate } from "@/components/shared/bidi-isolate";
import { CairoTime } from "@/components/shared/cairo-time";
import { EmptyState } from "@/components/shared/empty-state";
import { ErrorState } from "@/components/shared/error-state";
import { LoadingState } from "@/components/shared/loading-state";
import { PriceObservationDisplay } from "@/components/shared/price-observation-display";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { formatPhoneDisplay } from "@/lib/format/phone";
import type {
  ListMaterialsResult,
  MaterialDto,
} from "@/server/services/material.service";
import type {
  ListNotificationsResult,
  NotificationDto,
} from "@/server/services/notification.service";
import type {
  ListSuppliersResult,
  SupplierDto,
} from "@/server/services/supplier.service";

type ActiveTab = "catalogue" | "suppliers" | "alerts";

export interface MaterialsWorkspaceClientProps {
  initialTab?: ActiveTab;
  canWrite: boolean;
  canReadPrices: boolean;
  canWritePrices: boolean;
  canManagePriceAlerts: boolean;
  canAcknowledge: boolean;
  canReadNotifications: boolean;
  initialDefaultThreshold: number;
  initialAllowNegativeStock: boolean;
  defaultCurrency: string;
}

const materialFormSchema = z.object({
  name: z.string().trim().min(1).max(120),
  unit: z.enum(["PIECE", "BOX", "ML", "G"]),
  category: z.string().trim().max(80).optional(),
  lowStockThreshold: z.string().trim().optional(),
});

type MaterialFormValues = z.infer<typeof materialFormSchema>;

const supplierFormSchema = z.object({
  name: z.string().trim().min(1).max(120),
  phone: z.string().trim().max(40).optional(),
  notes: z.string().trim().max(500).optional(),
});

type SupplierFormValues = z.infer<typeof supplierFormSchema>;

/**
 * Bilingual Materials, Suppliers, Stock Ledger & Low-Stock Alerts workspace.
 */
export function MaterialsWorkspaceClient({
  initialTab = "catalogue",
  canWrite,
  canReadPrices,
  canWritePrices,
  canManagePriceAlerts,
  canAcknowledge,
  canReadNotifications,
  initialDefaultThreshold,
  initialAllowNegativeStock,
  defaultCurrency,
}: MaterialsWorkspaceClientProps) {
  const t = useTranslations("materials");
  const tNotif = useTranslations("notifications");
  const tCommon = useTranslations("common");

  const [activeTab, setActiveTab] = useState<ActiveTab>(initialTab);

  // Materials state
  const [materials, setMaterials] = useState<MaterialDto[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [clinicDefaultThreshold, setClinicDefaultThreshold] = useState(
    initialDefaultThreshold
  );
  const [allowNegativeStock, setAllowNegativeStock] = useState(
    initialAllowNegativeStock
  );
  const [materialQuery, setMaterialQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string>("__all__");
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [showArchivedMaterials, setShowArchivedMaterials] = useState(false);
  const [materialPage, setMaterialPage] = useState(1);
  const [materialPagination, setMaterialPagination] = useState({
    page: 1,
    pageSize: 25,
    totalCount: 0,
    totalPages: 1,
  });
  const [materialsLoading, setMaterialsLoading] = useState(true);
  const [materialsError, setMaterialsError] = useState<string | null>(null);

  // Suppliers state
  const [suppliers, setSuppliers] = useState<SupplierDto[]>([]);
  const [supplierQuery, setSupplierQuery] = useState("");
  const [showArchivedSuppliers, setShowArchivedSuppliers] = useState(false);
  const [supplierPage, setSupplierPage] = useState(1);
  const [supplierPagination, setSupplierPagination] = useState({
    page: 1,
    pageSize: 25,
    totalCount: 0,
    totalPages: 1,
  });
  const [suppliersLoading, setSuppliersLoading] = useState(false);
  const [suppliersError, setSuppliersError] = useState<string | null>(null);

  // Alerts state
  const [notifications, setNotifications] = useState<NotificationDto[]>([]);
  const [openLowStockCount, setOpenLowStockCount] = useState(0);
  const [alertStatusFilter, setAlertStatusFilter] = useState<string>("OPEN");
  const [alertsLoading, setAlertsLoading] = useState(false);
  const [alertsError, setAlertsError] = useState<string | null>(null);

  // Drawer & Dialog state
  const [ledgerMaterial, setLedgerMaterial] = useState<MaterialDto | null>(null);
  const [ledgerOpen, setLedgerOpen] = useState(false);
  const [pricesMaterial, setPricesMaterial] = useState<MaterialDto | null>(null);
  const [pricesOpen, setPricesOpen] = useState(false);
  const [materialDialogOpen, setMaterialDialogOpen] = useState(false);
  const [editingMaterial, setEditingMaterial] = useState<MaterialDto | null>(null);
  const [supplierDialogOpen, setSupplierDialogOpen] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<SupplierDto | null>(null);
  const [busyActionId, setBusyActionId] = useState<string | null>(null);

  const loadMaterials = useCallback(async () => {
    setMaterialsLoading(true);
    setMaterialsError(null);
    try {
      const params = new URLSearchParams();
      if (materialQuery.trim()) params.set("q", materialQuery.trim());
      if (categoryFilter !== "__all__") params.set("category", categoryFilter);
      if (lowStockOnly) params.set("lowStockOnly", "true");
      if (showArchivedMaterials) params.set("includeArchived", "true");
      params.set("page", String(materialPage));
      params.set("pageSize", "25");

      const response = await fetch(`/api/materials?${params.toString()}`, {
        cache: "no-store",
      });
      if (!response.ok) throw new Error("LOAD_FAILED");

      const data = (await response.json()) as ListMaterialsResult;
      setMaterials(data.items);
      setCategories(data.categories);
      setClinicDefaultThreshold(data.clinicDefaultThreshold);
      setAllowNegativeStock(data.allowNegativeStock);
      setMaterialPagination(data.pagination);
    } catch {
      setMaterialsError(t("toasts.loadError"));
    } finally {
      setMaterialsLoading(false);
    }
  }, [
    materialQuery,
    categoryFilter,
    lowStockOnly,
    showArchivedMaterials,
    materialPage,
    t,
  ]);

  const loadSuppliers = useCallback(async () => {
    setSuppliersLoading(true);
    setSuppliersError(null);
    try {
      const params = new URLSearchParams();
      if (supplierQuery.trim()) params.set("q", supplierQuery.trim());
      if (showArchivedSuppliers) params.set("includeArchived", "true");
      params.set("page", String(supplierPage));
      params.set("pageSize", "25");

      const response = await fetch(`/api/suppliers?${params.toString()}`, {
        cache: "no-store",
      });
      if (!response.ok) throw new Error("LOAD_FAILED");

      const data = (await response.json()) as ListSuppliersResult;
      setSuppliers(data.items);
      setSupplierPagination(data.pagination);
    } catch {
      setSuppliersError(t("toasts.loadError"));
    } finally {
      setSuppliersLoading(false);
    }
  }, [supplierQuery, showArchivedSuppliers, supplierPage, t]);

  const loadAlerts = useCallback(async () => {
    if (!canReadNotifications) return;
    setAlertsLoading(true);
    setAlertsError(null);
    try {
      const params = new URLSearchParams();
      if (alertStatusFilter !== "__all__") {
        params.set("status", alertStatusFilter);
      }
      params.set("page", "1");
      params.set("pageSize", "50");

      const response = await fetch(`/api/notifications?${params.toString()}`, {
        cache: "no-store",
      });
      if (!response.ok) throw new Error("LOAD_FAILED");

      const data = (await response.json()) as ListNotificationsResult;
      const materialAlerts = data.items.filter(
        (item) =>
          item.type === "LOW_STOCK" ||
          item.type === "LOW_STOCK_ESCALATION" ||
          (canReadPrices && item.type === "PRICE_CHANGE")
      );
      setNotifications(materialAlerts);
      setOpenLowStockCount(data.openLowStockCount);
    } catch {
      setAlertsError(t("toasts.loadError"));
    } finally {
      setAlertsLoading(false);
    }
  }, [canReadNotifications, canReadPrices, alertStatusFilter, t]);

  useEffect(() => {
    let cancelled = false;
    async function run() {
      try {
        const params = new URLSearchParams();
        if (materialQuery.trim()) params.set("q", materialQuery.trim());
        if (categoryFilter !== "__all__") params.set("category", categoryFilter);
        if (lowStockOnly) params.set("lowStockOnly", "true");
        if (showArchivedMaterials) params.set("includeArchived", "true");
        params.set("page", String(materialPage));
        params.set("pageSize", "25");

        const response = await fetch(`/api/materials?${params.toString()}`, {
          cache: "no-store",
        });
        if (!response.ok) throw new Error("LOAD_FAILED");
        const data = (await response.json()) as ListMaterialsResult;
        if (cancelled) return;
        setMaterials(data.items);
        setCategories(data.categories);
        setClinicDefaultThreshold(data.clinicDefaultThreshold);
        setAllowNegativeStock(data.allowNegativeStock);
        setMaterialPagination(data.pagination);
        setMaterialsError(null);
      } catch {
        if (!cancelled) setMaterialsError(t("toasts.loadError"));
      } finally {
        if (!cancelled) setMaterialsLoading(false);
      }
    }
    void run();
    return () => {
      cancelled = true;
    };
  }, [
    materialQuery,
    categoryFilter,
    lowStockOnly,
    showArchivedMaterials,
    materialPage,
    t,
  ]);

  useEffect(() => {
    if (activeTab !== "suppliers") return;
    let cancelled = false;
    async function run() {
      try {
        const params = new URLSearchParams();
        if (supplierQuery.trim()) params.set("q", supplierQuery.trim());
        if (showArchivedSuppliers) params.set("includeArchived", "true");
        params.set("page", String(supplierPage));
        params.set("pageSize", "25");

        const response = await fetch(`/api/suppliers?${params.toString()}`, {
          cache: "no-store",
        });
        if (!response.ok) throw new Error("LOAD_FAILED");
        const data = (await response.json()) as ListSuppliersResult;
        if (cancelled) return;
        setSuppliers(data.items);
        setSupplierPagination(data.pagination);
        setSuppliersError(null);
      } catch {
        if (!cancelled) setSuppliersError(t("toasts.loadError"));
      } finally {
        if (!cancelled) setSuppliersLoading(false);
      }
    }
    void run();
    return () => {
      cancelled = true;
    };
  }, [activeTab, supplierQuery, showArchivedSuppliers, supplierPage, t]);

  useEffect(() => {
    if (!canReadNotifications) return;
    let cancelled = false;
    async function run() {
      try {
        const params = new URLSearchParams();
        if (alertStatusFilter !== "__all__") {
          params.set("status", alertStatusFilter);
        }
        params.set("page", "1");
        params.set("pageSize", "50");

        const response = await fetch(`/api/notifications?${params.toString()}`, {
          cache: "no-store",
        });
        if (!response.ok) throw new Error("LOAD_FAILED");
        const data = (await response.json()) as ListNotificationsResult;
        if (cancelled) return;
        const materialAlerts = data.items.filter(
          (item) =>
            item.type === "LOW_STOCK" ||
            item.type === "LOW_STOCK_ESCALATION" ||
            (canReadPrices && item.type === "PRICE_CHANGE")
        );
        setNotifications(materialAlerts);
        setOpenLowStockCount(data.openLowStockCount);
        setAlertsError(null);
      } catch {
        if (!cancelled) setAlertsError(t("toasts.loadError"));
      } finally {
        if (!cancelled) setAlertsLoading(false);
      }
    }
    void run();
    return () => {
      cancelled = true;
    };
  }, [canReadNotifications, canReadPrices, alertStatusFilter, t]);

  // Material create/edit form
  const materialForm = useForm<MaterialFormValues>({
    resolver: zodResolver(materialFormSchema),
    defaultValues: {
      name: "",
      unit: "PIECE",
      category: "",
      lowStockThreshold: "",
    },
  });

  function openCreateMaterialDialog() {
    setEditingMaterial(null);
    materialForm.reset({
      name: "",
      unit: "PIECE",
      category: "",
      lowStockThreshold: "",
    });
    setMaterialDialogOpen(true);
  }

  function openEditMaterialDialog(item: MaterialDto) {
    setEditingMaterial(item);
    materialForm.reset({
      name: item.name,
      unit: item.unit,
      category: item.category ?? "",
      lowStockThreshold:
        item.lowStockThreshold !== null ? String(item.lowStockThreshold) : "",
    });
    setMaterialDialogOpen(true);
  }

  async function onSubmitMaterial(values: MaterialFormValues) {
    const thresholdRaw = values.lowStockThreshold?.trim() ?? "";
    const parsedThreshold =
      thresholdRaw.length > 0 ? Number.parseInt(thresholdRaw, 10) : null;

    if (
      parsedThreshold !== null &&
      (Number.isNaN(parsedThreshold) || parsedThreshold < 0)
    ) {
      materialForm.setError("lowStockThreshold", {
        message: t("materialForm.thresholdHelper", {
          defaultThreshold: clinicDefaultThreshold,
        }),
      });
      return;
    }

    const body = {
      name: values.name,
      unit: values.unit,
      category: values.category?.trim() ? values.category.trim() : null,
      lowStockThreshold: parsedThreshold,
    };

    try {
      const response = await fetch(
        editingMaterial ? `/api/materials/${editingMaterial.id}` : "/api/materials",
        {
          method: editingMaterial ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      );

      const payload = (await response.json()) as {
        error?: { message?: string };
      };

      if (!response.ok) {
        toast.error(payload.error?.message ?? t("toasts.actionError"));
        return;
      }

      toast.success(
        editingMaterial ? t("toasts.materialUpdated") : t("toasts.materialCreated")
      );
      setMaterialDialogOpen(false);
      await Promise.all([loadMaterials(), loadAlerts()]);
    } catch {
      toast.error(t("toasts.actionError"));
    }
  }

  // Supplier create/edit form
  const supplierForm = useForm<SupplierFormValues>({
    resolver: zodResolver(supplierFormSchema),
    defaultValues: {
      name: "",
      phone: "",
      notes: "",
    },
  });

  function openCreateSupplierDialog() {
    setEditingSupplier(null);
    supplierForm.reset({ name: "", phone: "", notes: "" });
    setSupplierDialogOpen(true);
  }

  function openEditSupplierDialog(item: SupplierDto) {
    setEditingSupplier(item);
    supplierForm.reset({
      name: item.name,
      phone: item.phoneE164 ?? "",
      notes: item.notes ?? "",
    });
    setSupplierDialogOpen(true);
  }

  async function onSubmitSupplier(values: SupplierFormValues) {
    const body = {
      name: values.name,
      phone: values.phone?.trim() ? values.phone.trim() : null,
      notes: values.notes?.trim() ? values.notes.trim() : null,
    };

    try {
      const response = await fetch(
        editingSupplier ? `/api/suppliers/${editingSupplier.id}` : "/api/suppliers",
        {
          method: editingSupplier ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      );

      const payload = (await response.json()) as {
        error?: { message?: string };
      };

      if (!response.ok) {
        toast.error(payload.error?.message ?? t("toasts.actionError"));
        return;
      }

      toast.success(
        editingSupplier ? t("toasts.supplierUpdated") : t("toasts.supplierCreated")
      );
      setSupplierDialogOpen(false);
      await loadSuppliers();
    } catch {
      toast.error(t("toasts.actionError"));
    }
  }

  async function handleMaterialAction(
    id: string,
    action: "archive" | "restore" | "delete"
  ) {
    setBusyActionId(id);
    try {
      const response = await fetch(
        action === "delete" ? `/api/materials/${id}` : `/api/materials/${id}/${action}`,
        {
          method: action === "delete" ? "DELETE" : "POST",
        }
      );
      const payload = (await response.json()) as {
        error?: { message?: string };
      };
      if (!response.ok) {
        toast.error(payload.error?.message ?? t("toasts.actionError"));
        return;
      }
      toast.success(
        action === "archive"
          ? t("toasts.materialArchived")
          : action === "restore"
            ? t("toasts.materialRestored")
            : t("toasts.materialDeleted")
      );
      await Promise.all([loadMaterials(), loadAlerts()]);
    } catch {
      toast.error(t("toasts.actionError"));
    } finally {
      setBusyActionId(null);
    }
  }

  async function handleSupplierAction(
    id: string,
    action: "archive" | "restore" | "delete"
  ) {
    setBusyActionId(id);
    try {
      const response = await fetch(
        action === "delete" ? `/api/suppliers/${id}` : `/api/suppliers/${id}/${action}`,
        {
          method: action === "delete" ? "DELETE" : "POST",
        }
      );
      const payload = (await response.json()) as {
        error?: { message?: string };
      };
      if (!response.ok) {
        toast.error(payload.error?.message ?? t("toasts.actionError"));
        return;
      }
      toast.success(
        action === "archive"
          ? t("toasts.supplierArchived")
          : action === "restore"
            ? t("toasts.supplierRestored")
            : t("toasts.supplierDeleted")
      );
      await loadSuppliers();
    } catch {
      toast.error(t("toasts.actionError"));
    } finally {
      setBusyActionId(null);
    }
  }

  async function handleNotificationAction(id: string, action: "read" | "acknowledge") {
    setBusyActionId(id);
    try {
      const response = await fetch(`/api/notifications/${id}/${action}`, {
        method: "POST",
      });
      if (!response.ok) {
        toast.error(tNotif("toasts.actionError"));
        return;
      }
      toast.success(
        action === "read" ? tNotif("toasts.markedRead") : tNotif("toasts.acknowledged")
      );
      await Promise.all([loadAlerts(), loadMaterials()]);
    } catch {
      toast.error(tNotif("toasts.actionError"));
    } finally {
      setBusyActionId(null);
    }
  }

  const activeMaterialCount = materials.filter((m) => m.archivedAt === null).length;
  const lowStockCount = materials.filter((m) => m.isLowStock).length;
  const negativeStockCount = materials.filter(
    (m) => m.archivedAt === null && m.onHandQuantity < 0
  ).length;

  return (
    <div className="flex flex-col gap-6">
      {/* Page header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">
            {t("pageTitle")}
          </h1>
          <p className="text-sm text-muted-foreground">{t("pageDescription")}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canWrite && activeTab !== "suppliers" ? (
            <Button type="button" onClick={openCreateMaterialDialog}>
              <Plus data-icon="inline-start" aria-hidden="true" />
              <span>{t("actions.addMaterial")}</span>
            </Button>
          ) : null}
          {canWrite && activeTab === "suppliers" ? (
            <Button type="button" onClick={openCreateSupplierDialog}>
              <Plus data-icon="inline-start" aria-hidden="true" />
              <span>{t("actions.addSupplier")}</span>
            </Button>
          ) : null}
        </div>
      </div>

      {/* Summary KPI strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card>
          <CardContent className="flex flex-col gap-1 p-4">
            <span className="text-xs font-medium text-muted-foreground">
              {t("stats.activeMaterials")}
            </span>
            <span className="text-2xl font-semibold text-foreground tabular-nums">
              {activeMaterialCount}
            </span>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex flex-col gap-1 p-4">
            <span className="text-xs font-medium text-muted-foreground">
              {t("stats.lowStockItems")}
            </span>
            <span className="text-2xl font-semibold text-[var(--status-warning-fg)] tabular-nums">
              {lowStockCount}
            </span>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex flex-col gap-1 p-4">
            <span className="text-xs font-medium text-muted-foreground">
              {t("stats.negativeStockItems")}
            </span>
            <span className="text-2xl font-semibold text-[var(--status-destructive-fg)] tabular-nums">
              {negativeStockCount}
            </span>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex flex-col gap-1 p-4">
            <span className="text-xs font-medium text-muted-foreground">
              {t("stats.openAlerts")}
            </span>
            <span className="text-2xl font-semibold text-primary tabular-nums">
              {openLowStockCount}
            </span>
          </CardContent>
        </Card>
      </div>

      {/* Navigation tabs */}
      <div
        role="tablist"
        aria-label={t("pageTitle")}
        className="flex flex-wrap items-center gap-2 border-b border-border pb-3"
      >
        <Button
          type="button"
          role="tab"
          aria-selected={activeTab === "catalogue"}
          variant={activeTab === "catalogue" ? "default" : "ghost"}
          size="sm"
          onClick={() => setActiveTab("catalogue")}
        >
          <Package data-icon="inline-start" aria-hidden="true" />
          <span>{t("tabs.catalogue")}</span>
        </Button>

        <Button
          type="button"
          role="tab"
          aria-selected={activeTab === "suppliers"}
          variant={activeTab === "suppliers" ? "default" : "ghost"}
          size="sm"
          onClick={() => setActiveTab("suppliers")}
        >
          <Truck data-icon="inline-start" aria-hidden="true" />
          <span>{t("tabs.suppliers")}</span>
        </Button>

        {canReadNotifications ? (
          <Button
            type="button"
            role="tab"
            aria-selected={activeTab === "alerts"}
            variant={activeTab === "alerts" ? "default" : "ghost"}
            size="sm"
            onClick={() => setActiveTab("alerts")}
          >
            <Bell data-icon="inline-start" aria-hidden="true" />
            <span>{t("tabs.alerts")}</span>
            {openLowStockCount > 0 ? (
              <Badge
                variant="secondary"
                className="ms-1 rounded-full px-1.5 py-0 text-xs tabular-nums"
              >
                {openLowStockCount}
              </Badge>
            ) : null}
          </Button>
        ) : null}
      </div>

      {/* TAB 1: Stock & Catalogue */}
      {activeTab === "catalogue" ? (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative min-w-56 flex-1">
              <Search
                className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                value={materialQuery}
                onChange={(e) => {
                  setMaterialQuery(e.target.value);
                  setMaterialPage(1);
                }}
                placeholder={t("filters.searchMaterialsPlaceholder")}
                className="ps-9"
              />
            </div>

            <Select
              value={categoryFilter}
              onValueChange={(value) => {
                setCategoryFilter(value);
                setMaterialPage(1);
              }}
            >
              <SelectTrigger className="w-48">
                <SelectValue placeholder={t("filters.allCategories")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__all__">{t("filters.allCategories")}</SelectItem>
                {categories.map((cat) => (
                  <SelectItem key={cat} value={cat}>
                    {cat}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Button
              type="button"
              variant={lowStockOnly ? "default" : "outline"}
              size="sm"
              onClick={() => {
                setLowStockOnly((prev) => !prev);
                setMaterialPage(1);
              }}
            >
              <AlertTriangle data-icon="inline-start" aria-hidden="true" />
              <span>{t("filters.lowStockOnly")}</span>
            </Button>

            <Button
              type="button"
              variant={showArchivedMaterials ? "secondary" : "outline"}
              size="sm"
              onClick={() => {
                setShowArchivedMaterials((prev) => !prev);
                setMaterialPage(1);
              }}
            >
              <Archive data-icon="inline-start" aria-hidden="true" />
              <span>{t("filters.showArchived")}</span>
            </Button>

            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => void loadMaterials()}
              aria-label={t("actions.refresh")}
            >
              <RefreshCw className="size-4" aria-hidden="true" />
            </Button>
          </div>

          {materialsLoading && materials.length === 0 ? (
            <LoadingState rows={5} />
          ) : materialsError ? (
            <ErrorState
              title={t("toasts.loadError")}
              description={materialsError}
              onRetry={() => void loadMaterials()}
              retryLabel={tCommon("retry")}
            />
          ) : materials.length === 0 ? (
            <EmptyState
              title={t("empty.materialsTitle")}
              description={t("empty.materialsDescription")}
              action={
                canWrite ? (
                  <Button type="button" onClick={openCreateMaterialDialog}>
                    <Plus data-icon="inline-start" aria-hidden="true" />
                    <span>{t("actions.addMaterial")}</span>
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <Card>
              <CardContent className="p-0">
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="text-start">
                          {t("table.material")}
                        </TableHead>
                        <TableHead className="text-start">{t("table.unit")}</TableHead>
                        <TableHead className="text-end">{t("table.onHand")}</TableHead>
                        <TableHead className="text-end">
                          {t("table.threshold")}
                        </TableHead>
                        <TableHead className="text-start">
                          {t("table.status")}
                        </TableHead>
                        <TableHead className="text-end">{t("table.actions")}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {materials.map((item) => {
                        const isArchived = item.archivedAt !== null;
                        const isNegative = item.onHandQuantity < 0;

                        return (
                          <TableRow key={item.id}>
                            <TableCell className="text-start">
                              <div className="flex flex-col gap-0.5">
                                <span className="font-medium text-foreground">
                                  {item.name}
                                </span>
                                <span className="text-xs text-muted-foreground">
                                  {item.category ?? t("table.noCategory")}
                                </span>
                              </div>
                            </TableCell>
                            <TableCell className="text-start">
                              <Badge variant="secondary">
                                {t(`units.${item.unit}`)}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-end font-semibold tabular-nums">
                              <span
                                className={
                                  isNegative
                                    ? "text-[var(--status-destructive-fg)]"
                                    : item.isLowStock
                                      ? "text-[var(--status-warning-fg)]"
                                      : "text-foreground"
                                }
                              >
                                {item.onHandQuantity}
                              </span>
                            </TableCell>
                            <TableCell className="text-end text-muted-foreground tabular-nums">
                              <span>{item.effectiveThreshold}</span>
                              {item.lowStockThreshold === null ? (
                                <span className="ms-1 text-xs">
                                  ({t("table.clinicDefault")})
                                </span>
                              ) : null}
                            </TableCell>
                            <TableCell className="text-start">
                              <div className="flex flex-wrap items-center gap-1.5">
                                {isArchived ? (
                                  <Badge
                                    variant="outline"
                                    className="border-[var(--status-neutral-border)] bg-[var(--status-neutral-bg)] text-[var(--status-neutral-fg)]"
                                  >
                                    {t("badges.archived")}
                                  </Badge>
                                ) : isNegative ? (
                                  <Badge
                                    variant="outline"
                                    className="border-[var(--status-destructive-border)] bg-[var(--status-destructive-bg)] text-[var(--status-destructive-fg)]"
                                  >
                                    {t("badges.negativeStock")}
                                  </Badge>
                                ) : item.isLowStock ? (
                                  <Badge
                                    variant="outline"
                                    className="border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] text-[var(--status-warning-fg)]"
                                  >
                                    {t("badges.lowStock")}
                                  </Badge>
                                ) : (
                                  <Badge
                                    variant="outline"
                                    className="border-[var(--status-success-border)] bg-[var(--status-success-bg)] text-[var(--status-success-fg)]"
                                  >
                                    {t("badges.healthy")}
                                  </Badge>
                                )}
                              </div>
                            </TableCell>
                            <TableCell className="text-end">
                              <div className="flex flex-wrap items-center justify-end gap-1">
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="xs"
                                  onClick={() => {
                                    setLedgerMaterial(item);
                                    setLedgerOpen(true);
                                  }}
                                >
                                  <BookOpen
                                    className="me-1 size-3.5"
                                    aria-hidden="true"
                                  />
                                  <span>{t("actions.openLedger")}</span>
                                </Button>

                                {canReadPrices ? (
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="xs"
                                    onClick={() => {
                                      setPricesMaterial(item);
                                      setPricesOpen(true);
                                    }}
                                  >
                                    <Tag className="me-1 size-3.5" aria-hidden="true" />
                                    <span>{t("actions.openPrices")}</span>
                                  </Button>
                                ) : null}

                                {canWrite ? (
                                  <>
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="icon-xs"
                                      aria-label={t("actions.editMaterial")}
                                      onClick={() => openEditMaterialDialog(item)}
                                    >
                                      <Pencil className="size-3.5" aria-hidden="true" />
                                    </Button>

                                    {isArchived ? (
                                      <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon-xs"
                                        disabled={busyActionId === item.id}
                                        aria-label={t("actions.restore")}
                                        onClick={() =>
                                          void handleMaterialAction(item.id, "restore")
                                        }
                                      >
                                        <ArchiveRestore
                                          className="size-3.5"
                                          aria-hidden="true"
                                        />
                                      </Button>
                                    ) : (
                                      <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon-xs"
                                        disabled={busyActionId === item.id}
                                        aria-label={t("actions.archive")}
                                        onClick={() =>
                                          void handleMaterialAction(item.id, "archive")
                                        }
                                      >
                                        <Archive
                                          className="size-3.5"
                                          aria-hidden="true"
                                        />
                                      </Button>
                                    )}

                                    {!item.hasHistory ? (
                                      <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon-xs"
                                        disabled={busyActionId === item.id}
                                        aria-label={t("actions.delete")}
                                        className="text-destructive hover:text-destructive"
                                        onClick={() =>
                                          void handleMaterialAction(item.id, "delete")
                                        }
                                      >
                                        <Trash2
                                          className="size-3.5"
                                          aria-hidden="true"
                                        />
                                      </Button>
                                    ) : null}
                                  </>
                                ) : null}
                              </div>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>

                {materialPagination.totalPages > 1 ? (
                  <div className="flex items-center justify-between gap-2 border-t border-border px-4 py-3">
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {t("table.pageSummary", materialPagination)}
                    </span>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        disabled={materialPage <= 1 || materialsLoading}
                        onClick={() => setMaterialPage((p) => Math.max(1, p - 1))}
                      >
                        {t("actions.previousPage")}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        disabled={
                          materialPage >= materialPagination.totalPages ||
                          materialsLoading
                        }
                        onClick={() =>
                          setMaterialPage((p) =>
                            Math.min(materialPagination.totalPages, p + 1)
                          )
                        }
                      >
                        {t("actions.nextPage")}
                      </Button>
                    </div>
                  </div>
                ) : null}
              </CardContent>
            </Card>
          )}
        </div>
      ) : null}

      {/* TAB 2: Suppliers */}
      {activeTab === "suppliers" ? (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative min-w-56 flex-1">
              <Search
                className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                value={supplierQuery}
                onChange={(e) => {
                  setSupplierQuery(e.target.value);
                  setSupplierPage(1);
                }}
                placeholder={t("filters.searchSuppliersPlaceholder")}
                className="ps-9"
              />
            </div>

            <Button
              type="button"
              variant={showArchivedSuppliers ? "secondary" : "outline"}
              size="sm"
              onClick={() => {
                setShowArchivedSuppliers((prev) => !prev);
                setSupplierPage(1);
              }}
            >
              <Archive data-icon="inline-start" aria-hidden="true" />
              <span>{t("filters.showArchived")}</span>
            </Button>

            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => void loadSuppliers()}
              aria-label={t("actions.refresh")}
            >
              <RefreshCw className="size-4" aria-hidden="true" />
            </Button>
          </div>

          {suppliersLoading && suppliers.length === 0 ? (
            <LoadingState rows={4} />
          ) : suppliersError ? (
            <ErrorState
              title={t("toasts.loadError")}
              description={suppliersError}
              onRetry={() => void loadSuppliers()}
              retryLabel={tCommon("retry")}
            />
          ) : suppliers.length === 0 ? (
            <EmptyState
              title={t("empty.suppliersTitle")}
              description={t("empty.suppliersDescription")}
              action={
                canWrite ? (
                  <Button type="button" onClick={openCreateSupplierDialog}>
                    <Plus data-icon="inline-start" aria-hidden="true" />
                    <span>{t("actions.addSupplier")}</span>
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <Card>
              <CardContent className="p-0">
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="text-start">
                          {t("table.supplier")}
                        </TableHead>
                        <TableHead className="text-start">{t("table.phone")}</TableHead>
                        <TableHead className="text-start">{t("table.notes")}</TableHead>
                        <TableHead className="text-start">
                          {t("table.status")}
                        </TableHead>
                        <TableHead className="text-end">{t("table.actions")}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {suppliers.map((item) => {
                        const isArchived = item.archivedAt !== null;
                        return (
                          <TableRow key={item.id}>
                            <TableCell className="text-start font-medium text-foreground">
                              {item.name}
                            </TableCell>
                            <TableCell className="text-start text-muted-foreground">
                              {item.phoneE164 ? (
                                <BidiIsolate>
                                  {formatPhoneDisplay(item.phoneE164)}
                                </BidiIsolate>
                              ) : (
                                t("table.noPhone")
                              )}
                            </TableCell>
                            <TableCell className="max-w-xs truncate text-start text-sm text-muted-foreground">
                              {item.notes ?? t("table.noNotes")}
                            </TableCell>
                            <TableCell className="text-start">
                              <Badge
                                variant="outline"
                                className={
                                  isArchived
                                    ? "border-[var(--status-neutral-border)] bg-[var(--status-neutral-bg)] text-[var(--status-neutral-fg)]"
                                    : "border-[var(--status-success-border)] bg-[var(--status-success-bg)] text-[var(--status-success-fg)]"
                                }
                              >
                                {isArchived ? t("badges.archived") : t("badges.active")}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-end">
                              {canWrite ? (
                                <div className="flex items-center justify-end gap-1">
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon-xs"
                                    aria-label={t("actions.editSupplier")}
                                    onClick={() => openEditSupplierDialog(item)}
                                  >
                                    <Pencil className="size-3.5" aria-hidden="true" />
                                  </Button>
                                  {isArchived ? (
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="icon-xs"
                                      disabled={busyActionId === item.id}
                                      aria-label={t("actions.restore")}
                                      onClick={() =>
                                        void handleSupplierAction(item.id, "restore")
                                      }
                                    >
                                      <ArchiveRestore
                                        className="size-3.5"
                                        aria-hidden="true"
                                      />
                                    </Button>
                                  ) : (
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="icon-xs"
                                      disabled={busyActionId === item.id}
                                      aria-label={t("actions.archive")}
                                      onClick={() =>
                                        void handleSupplierAction(item.id, "archive")
                                      }
                                    >
                                      <Archive
                                        className="size-3.5"
                                        aria-hidden="true"
                                      />
                                    </Button>
                                  )}
                                  {!item.hasHistory ? (
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="icon-xs"
                                      disabled={busyActionId === item.id}
                                      aria-label={t("actions.delete")}
                                      className="text-destructive hover:text-destructive"
                                      onClick={() =>
                                        void handleSupplierAction(item.id, "delete")
                                      }
                                    >
                                      <Trash2 className="size-3.5" aria-hidden="true" />
                                    </Button>
                                  ) : null}
                                </div>
                              ) : null}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>

                {supplierPagination.totalPages > 1 ? (
                  <div className="flex items-center justify-between gap-2 border-t border-border px-4 py-3">
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {t("table.pageSummary", supplierPagination)}
                    </span>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        disabled={supplierPage <= 1 || suppliersLoading}
                        onClick={() => setSupplierPage((p) => Math.max(1, p - 1))}
                      >
                        {t("actions.previousPage")}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        disabled={
                          supplierPage >= supplierPagination.totalPages ||
                          suppliersLoading
                        }
                        onClick={() =>
                          setSupplierPage((p) =>
                            Math.min(supplierPagination.totalPages, p + 1)
                          )
                        }
                      >
                        {t("actions.nextPage")}
                      </Button>
                    </div>
                  </div>
                ) : null}
              </CardContent>
            </Card>
          )}
        </div>
      ) : null}

      {/* TAB 3: Low-Stock Alerts */}
      {activeTab === "alerts" && canReadNotifications ? (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Select value={alertStatusFilter} onValueChange={setAlertStatusFilter}>
              <SelectTrigger className="w-48">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="OPEN">{tNotif("filters.OPEN")}</SelectItem>
                <SelectItem value="ACKNOWLEDGED">
                  {tNotif("filters.ACKNOWLEDGED")}
                </SelectItem>
                <SelectItem value="RESOLVED">{tNotif("filters.RESOLVED")}</SelectItem>
                <SelectItem value="__all__">{tNotif("filters.all")}</SelectItem>
              </SelectContent>
            </Select>

            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => void loadAlerts()}
            >
              <RefreshCw data-icon="inline-start" aria-hidden="true" />
              <span>{t("actions.refresh")}</span>
            </Button>
          </div>

          {alertsLoading && notifications.length === 0 ? (
            <LoadingState rows={3} />
          ) : alertsError ? (
            <ErrorState
              title={t("toasts.loadError")}
              description={alertsError}
              onRetry={() => void loadAlerts()}
              retryLabel={tCommon("retry")}
            />
          ) : notifications.length === 0 ? (
            <EmptyState
              title={tNotif("emptyTitle")}
              description={tNotif("emptyDescription")}
            />
          ) : (
            <div className="flex flex-col gap-3">
              {notifications.map((item) => {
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
                  <Card key={item.id}>
                    <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4">
                      <div className="flex flex-col gap-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge
                            variant="outline"
                            className={
                              isEscalation
                                ? "border-[var(--status-destructive-border)] bg-[var(--status-destructive-bg)] text-[var(--status-destructive-fg)]"
                                : "border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] text-[var(--status-warning-fg)]"
                            }
                          >
                            {tNotif(`types.${item.type}`)}
                          </Badge>
                          <span className="font-semibold text-foreground">
                            {item.title}
                          </span>
                          <Badge variant="secondary">
                            {tNotif(`statuses.${item.status}`)}
                          </Badge>
                        </div>

                        {onHand !== null && threshold !== null ? (
                          <p className="text-sm text-muted-foreground tabular-nums">
                            {tNotif("summary.stockLevel", {
                              onHand,
                              threshold,
                            })}
                          </p>
                        ) : digestCount !== null ? (
                          <p className="text-sm text-muted-foreground tabular-nums">
                            {tNotif("summary.digestItems", {
                              count: digestCount,
                            })}
                          </p>
                        ) : item.type === "PRICE_CHANGE" &&
                          typeof item.payload.unitPriceMinor === "number" &&
                          typeof item.payload.observedAt === "string" &&
                          typeof item.payload.sourceType === "string" &&
                          typeof item.payload.sourceReference === "string" ? (
                          <div className="flex flex-col gap-1.5 pt-1">
                            {typeof item.payload.supplierName === "string" &&
                            typeof item.payload.percentageChange === "number" ? (
                              <p className="text-sm text-muted-foreground tabular-nums">
                                {tNotif("summary.priceChange", {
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
                                  : defaultCurrency
                              }
                              quantityPriced={
                                typeof item.payload.quantityPriced === "number"
                                  ? item.payload.quantityPriced
                                  : undefined
                              }
                              unitPriced={
                                typeof item.payload.unitPriced === "string"
                                  ? item.payload.unitPriced
                                  : undefined
                              }
                              observedAt={item.payload.observedAt}
                              sourceType={item.payload.sourceType as PriceSourceType}
                              sourceReference={item.payload.sourceReference}
                              compact
                            />
                          </div>
                        ) : null}

                        <div className="text-xs text-muted-foreground">
                          <CairoTime value={item.createdAt} mode="dateTime" />
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        {isUnread ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={busyActionId === item.id}
                            onClick={() =>
                              void handleNotificationAction(item.id, "read")
                            }
                          >
                            <Check data-icon="inline-start" aria-hidden="true" />
                            <span>{tNotif("actions.markRead")}</span>
                          </Button>
                        ) : null}

                        {canAcknowledge && isOpen ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={busyActionId === item.id}
                            onClick={() =>
                              void handleNotificationAction(item.id, "acknowledge")
                            }
                          >
                            <CheckCheck data-icon="inline-start" aria-hidden="true" />
                            <span>{tNotif("actions.acknowledge")}</span>
                          </Button>
                        ) : null}
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}

          {canReadPrices ? (
            <PriceAlertRulesPanel
              materials={materials}
              canManageAlerts={canManagePriceAlerts}
            />
          ) : null}
        </div>
      ) : null}

      {/* Material Detail & Stock Movement Ledger Drawer */}
      <MaterialLedgerDrawer
        key={ledgerMaterial?.id ?? "none"}
        material={ledgerMaterial}
        open={ledgerOpen}
        onOpenChange={setLedgerOpen}
        canWrite={canWrite}
        allowNegativeStock={allowNegativeStock}
        onMaterialUpdated={(updated) => {
          setLedgerMaterial(updated);
          setMaterials((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
          void loadAlerts();
        }}
      />

      {/* Supplier Price Observations Drawer (only mounted when authorized) */}
      {canReadPrices ? (
        <MaterialPricesDrawer
          key={pricesMaterial?.id ?? "prices-none"}
          material={pricesMaterial}
          open={pricesOpen}
          onOpenChange={setPricesOpen}
          canWritePrices={canWritePrices}
          defaultCurrency={defaultCurrency}
          onPriceRecorded={() => {
            void loadAlerts();
          }}
        />
      ) : null}

      {/* Create / Edit Material Dialog */}
      <Dialog open={materialDialogOpen} onOpenChange={setMaterialDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editingMaterial
                ? t("materialForm.editTitle")
                : t("materialForm.createTitle")}
            </DialogTitle>
            <DialogDescription>{t("materialForm.description")}</DialogDescription>
          </DialogHeader>

          <form
            onSubmit={materialForm.handleSubmit(onSubmitMaterial)}
            className="flex flex-col gap-4"
          >
            <FieldGroup className="flex flex-col gap-4">
              <Field
                data-invalid={Boolean(materialForm.formState.errors.name) || undefined}
              >
                <FieldLabel htmlFor="material-name">
                  {t("materialForm.nameLabel")}
                </FieldLabel>
                <Input
                  id="material-name"
                  placeholder={t("materialForm.namePlaceholder")}
                  aria-invalid={Boolean(materialForm.formState.errors.name)}
                  {...materialForm.register("name")}
                />
                {materialForm.formState.errors.name ? (
                  <FieldError>{materialForm.formState.errors.name.message}</FieldError>
                ) : null}
              </Field>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="material-unit">
                    {t("materialForm.unitLabel")}
                  </FieldLabel>
                  <Controller
                    control={materialForm.control}
                    name="unit"
                    render={({ field }) => (
                      <Select value={field.value} onValueChange={field.onChange}>
                        <SelectTrigger id="material-unit">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="PIECE">{t("units.PIECE")}</SelectItem>
                          <SelectItem value="BOX">{t("units.BOX")}</SelectItem>
                          <SelectItem value="ML">{t("units.ML")}</SelectItem>
                          <SelectItem value="G">{t("units.G")}</SelectItem>
                        </SelectContent>
                      </Select>
                    )}
                  />
                </Field>

                <Field>
                  <FieldLabel htmlFor="material-category">
                    {t("materialForm.categoryLabel")}
                  </FieldLabel>
                  <Input
                    id="material-category"
                    placeholder={t("materialForm.categoryPlaceholder")}
                    {...materialForm.register("category")}
                  />
                </Field>
              </div>

              <Field
                data-invalid={
                  Boolean(materialForm.formState.errors.lowStockThreshold) || undefined
                }
              >
                <FieldLabel htmlFor="material-threshold">
                  {t("materialForm.thresholdLabel")}
                </FieldLabel>
                <Input
                  id="material-threshold"
                  type="number"
                  min={0}
                  step={1}
                  placeholder={t("materialForm.thresholdPlaceholder", {
                    defaultThreshold: clinicDefaultThreshold,
                  })}
                  className="tabular-nums"
                  {...materialForm.register("lowStockThreshold")}
                />
                <FieldDescription>
                  {t("materialForm.thresholdHelper", {
                    defaultThreshold: clinicDefaultThreshold,
                  })}
                </FieldDescription>
                {materialForm.formState.errors.lowStockThreshold ? (
                  <FieldError>
                    {materialForm.formState.errors.lowStockThreshold.message}
                  </FieldError>
                ) : null}
              </Field>
            </FieldGroup>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setMaterialDialogOpen(false)}
              >
                {tCommon("cancel")}
              </Button>
              <Button type="submit" disabled={materialForm.formState.isSubmitting}>
                {materialForm.formState.isSubmitting ? (
                  <Spinner className="size-3.5" />
                ) : null}
                <span>
                  {materialForm.formState.isSubmitting
                    ? t("materialForm.saving")
                    : editingMaterial
                      ? t("materialForm.saveEdit")
                      : t("materialForm.saveCreate")}
                </span>
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Create / Edit Supplier Dialog */}
      <Dialog open={supplierDialogOpen} onOpenChange={setSupplierDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editingSupplier
                ? t("supplierForm.editTitle")
                : t("supplierForm.createTitle")}
            </DialogTitle>
            <DialogDescription>{t("supplierForm.description")}</DialogDescription>
          </DialogHeader>

          <form
            onSubmit={supplierForm.handleSubmit(onSubmitSupplier)}
            className="flex flex-col gap-4"
          >
            <FieldGroup className="flex flex-col gap-4">
              <Field
                data-invalid={Boolean(supplierForm.formState.errors.name) || undefined}
              >
                <FieldLabel htmlFor="supplier-name">
                  {t("supplierForm.nameLabel")}
                </FieldLabel>
                <Input
                  id="supplier-name"
                  placeholder={t("supplierForm.namePlaceholder")}
                  aria-invalid={Boolean(supplierForm.formState.errors.name)}
                  {...supplierForm.register("name")}
                />
                {supplierForm.formState.errors.name ? (
                  <FieldError>{supplierForm.formState.errors.name.message}</FieldError>
                ) : null}
              </Field>

              <Field>
                <FieldLabel htmlFor="supplier-phone">
                  {t("supplierForm.phoneLabel")}
                </FieldLabel>
                <Input
                  id="supplier-phone"
                  type="tel"
                  dir="ltr"
                  className="rtl:text-end"
                  placeholder={t("supplierForm.phonePlaceholder")}
                  {...supplierForm.register("phone")}
                />
              </Field>

              <Field>
                <FieldLabel htmlFor="supplier-notes">
                  {t("supplierForm.notesLabel")}
                </FieldLabel>
                <Textarea
                  id="supplier-notes"
                  rows={3}
                  placeholder={t("supplierForm.notesPlaceholder")}
                  {...supplierForm.register("notes")}
                />
              </Field>
            </FieldGroup>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setSupplierDialogOpen(false)}
              >
                {tCommon("cancel")}
              </Button>
              <Button type="submit" disabled={supplierForm.formState.isSubmitting}>
                {supplierForm.formState.isSubmitting ? (
                  <Spinner className="size-3.5" />
                ) : null}
                <span>
                  {supplierForm.formState.isSubmitting
                    ? t("supplierForm.saving")
                    : editingSupplier
                      ? t("supplierForm.saveEdit")
                      : t("supplierForm.saveCreate")}
                </span>
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
