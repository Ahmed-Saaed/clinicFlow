"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileCheck2,
  Pencil,
  PhoneCall,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ApprovalDetailDrawer } from "@/components/approvals/approval-detail-drawer";
import { BidiIsolate } from "@/components/shared/bidi-isolate";
import { EmptyState } from "@/components/shared/empty-state";
import { ErrorState } from "@/components/shared/error-state";
import { LoadingState } from "@/components/shared/loading-state";
import { getDomainStatusTone, StatusBadge } from "@/components/shared/status-badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type {
  ApprovalRequestDto,
  ChaseListResult,
  ListApprovalRequestsResult,
} from "@/server/services/approval.service";
import type { InsurerDto, ListInsurersResult } from "@/server/services/insurer.service";

interface PatientOption {
  id: string;
  fullName: string;
  phoneE164: string | null;
}

export interface ApprovalsWorkspaceClientProps {
  initialTab: "chase" | "requests" | "insurers";
  canWrite: boolean;
  canChase: boolean;
  canManageInsurers: boolean;
  canReadPatients: boolean;
}

/**
 * Bilingual Insurance Pre-Approvals workspace:
 * - Live Daily Summary grouped by insurer (reconciled 1:1 with the chase list)
 * - Overdue Chase List sorted by longest wait first (read-time hours waiting)
 * - All Approval Requests directory with search and status filters
 * - Insurers Directory with turnaround SLA management
 */
export function ApprovalsWorkspaceClient({
  initialTab,
  canWrite,
  canChase,
  canManageInsurers,
  canReadPatients,
}: ApprovalsWorkspaceClientProps) {
  const t = useTranslations("approvals");
  const tCommon = useTranslations("common");

  const [activeTab, setActiveTab] = useState<"chase" | "requests" | "insurers">(
    initialTab
  );

  // Chase list + daily insurer summary state
  const [chaseData, setChaseData] = useState<ChaseListResult | null>(null);
  const [chaseInsurerFilter, setChaseInsurerFilter] = useState<string>("ALL");
  const [isLoadingChase, setIsLoadingChase] = useState(true);
  const [chaseError, setChaseError] = useState<string | null>(null);
  const [isRunningChaseJob, setIsRunningChaseJob] = useState(false);

  // All approval requests state
  const [requestsData, setRequestsData] = useState<ListApprovalRequestsResult | null>(
    null
  );
  const [statusFilter, setStatusFilter] = useState<string>("OPEN");
  const [requestInsurerFilter, setRequestInsurerFilter] = useState<string>("ALL");
  const [requestSearch, setRequestSearch] = useState("");
  const [requestsPage, setRequestsPage] = useState(1);
  const [isLoadingRequests, setIsLoadingRequests] = useState(false);
  const [requestsError, setRequestsError] = useState<string | null>(null);

  // Insurers state
  const [insurersData, setInsurersData] = useState<ListInsurersResult | null>(null);
  const [activeInsurers, setActiveInsurers] = useState<InsurerDto[]>([]);
  const [insurerSearch, setInsurerSearch] = useState("");
  const [includeInactiveInsurers, setIncludeInactiveInsurers] = useState(false);
  const [isLoadingInsurers, setIsLoadingInsurers] = useState(false);
  const [insurersError, setInsurersError] = useState<string | null>(null);

  // Detail & chase drawer state
  const [selectedApprovalId, setSelectedApprovalId] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Create approval dialog state
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [patientMode, setPatientMode] = useState<"existing" | "new">(
    canReadPatients ? "existing" : "new"
  );
  const [patientQuery, setPatientQuery] = useState("");
  const [patientOptions, setPatientOptions] = useState<PatientOption[]>([]);
  const [selectedPatientId, setSelectedPatientId] = useState("");
  const [newPatientName, setNewPatientName] = useState("");
  const [newPatientPhone, setNewPatientPhone] = useState("");
  const [selectedInsurerId, setSelectedInsurerId] = useState("");
  const [serviceCode, setServiceCode] = useState("");
  const [promisedHours, setPromisedHours] = useState("48");
  const [insurerReference, setInsurerReference] = useState("");
  const [requestedAtLocal, setRequestedAtLocal] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const [isCreatingRequest, setIsCreatingRequest] = useState(false);

  // Insurer create/edit dialog state
  const [insurerDialogOpen, setInsurerDialogOpen] = useState(false);
  const [editingInsurer, setEditingInsurer] = useState<InsurerDto | null>(null);
  const [insurerName, setInsurerName] = useState("");
  const [insurerContactChannel, setInsurerContactChannel] = useState("");
  const [insurerPortalUrl, setInsurerPortalUrl] = useState("");
  const [insurerDefaultTurnaround, setInsurerDefaultTurnaround] = useState("48");
  const [insurerActive, setInsurerActive] = useState(true);
  const [insurerFormError, setInsurerFormError] = useState<string | null>(null);
  const [isSavingInsurer, setIsSavingInsurer] = useState(false);

  const loadChaseList = useCallback(async () => {
    setIsLoadingChase(true);
    setChaseError(null);
    try {
      const params = new URLSearchParams({ page: "1", pageSize: "50" });
      if (chaseInsurerFilter !== "ALL") {
        params.set("insurerId", chaseInsurerFilter);
      }
      const response = await fetch(
        `/api/approval-requests/chase-list?${params.toString()}`,
        { cache: "no-store" }
      );
      if (!response.ok) {
        throw new Error(t("errors.loadFailed"));
      }
      const data = (await response.json()) as ChaseListResult;
      setChaseData(data);
    } catch {
      setChaseError(t("errors.loadFailed"));
    } finally {
      setIsLoadingChase(false);
    }
  }, [chaseInsurerFilter, t]);

  const loadRequests = useCallback(async () => {
    setIsLoadingRequests(true);
    setRequestsError(null);
    try {
      const params = new URLSearchParams({
        status: statusFilter,
        page: String(requestsPage),
        pageSize: "25",
      });
      if (requestInsurerFilter !== "ALL") {
        params.set("insurerId", requestInsurerFilter);
      }
      if (requestSearch.trim().length > 0) {
        params.set("q", requestSearch.trim());
      }
      const response = await fetch(`/api/approval-requests?${params.toString()}`, {
        cache: "no-store",
      });
      if (!response.ok) {
        throw new Error(t("errors.loadFailed"));
      }
      const data = (await response.json()) as ListApprovalRequestsResult;
      setRequestsData(data);
    } catch {
      setRequestsError(t("errors.loadFailed"));
    } finally {
      setIsLoadingRequests(false);
    }
  }, [requestInsurerFilter, requestSearch, requestsPage, statusFilter, t]);

  const loadInsurers = useCallback(async () => {
    setIsLoadingInsurers(true);
    setInsurersError(null);
    try {
      const params = new URLSearchParams({
        page: "1",
        pageSize: "100",
        includeInactive: includeInactiveInsurers ? "true" : "false",
      });
      if (insurerSearch.trim().length > 0) {
        params.set("q", insurerSearch.trim());
      }
      const response = await fetch(`/api/insurers?${params.toString()}`, {
        cache: "no-store",
      });
      if (!response.ok) {
        throw new Error(t("errors.loadFailed"));
      }
      const data = (await response.json()) as ListInsurersResult;
      setInsurersData(data);
      if (!includeInactiveInsurers && insurerSearch.trim().length === 0) {
        setActiveInsurers(data.items.filter((item) => item.active));
      }
    } catch {
      setInsurersError(t("errors.loadFailed"));
    } finally {
      setIsLoadingInsurers(false);
    }
  }, [includeInactiveInsurers, insurerSearch, t]);

  const loadActiveInsurersForPickers = useCallback(async () => {
    try {
      const response = await fetch("/api/insurers?page=1&pageSize=100", {
        cache: "no-store",
      });
      if (!response.ok) return;
      const data = (await response.json()) as ListInsurersResult;
      setActiveInsurers(data.items.filter((item) => item.active));
    } catch {
      // Non-blocking picker refresh.
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function fetchChase() {
      try {
        const params = new URLSearchParams({ page: "1", pageSize: "50" });
        if (chaseInsurerFilter !== "ALL") {
          params.set("insurerId", chaseInsurerFilter);
        }
        const response = await fetch(
          `/api/approval-requests/chase-list?${params.toString()}`,
          { cache: "no-store" }
        );
        if (!response.ok) {
          throw new Error(t("errors.loadFailed"));
        }
        const data = (await response.json()) as ChaseListResult;
        if (!cancelled) {
          setChaseData(data);
          setChaseError(null);
        }
      } catch {
        if (!cancelled) {
          setChaseError(t("errors.loadFailed"));
        }
      } finally {
        if (!cancelled) {
          setIsLoadingChase(false);
        }
      }
    }

    void fetchChase();
    return () => {
      cancelled = true;
    };
  }, [chaseInsurerFilter, t]);

  useEffect(() => {
    let cancelled = false;

    async function fetchPickers() {
      try {
        const response = await fetch("/api/insurers?page=1&pageSize=100", {
          cache: "no-store",
        });
        if (!response.ok || cancelled) return;
        const data = (await response.json()) as ListInsurersResult;
        if (!cancelled) {
          setActiveInsurers(data.items.filter((item) => item.active));
        }
      } catch {
        // Non-blocking picker refresh.
      }
    }

    void fetchPickers();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (activeTab !== "requests") return;
    let cancelled = false;

    async function fetchRequests() {
      try {
        const params = new URLSearchParams({
          status: statusFilter,
          page: String(requestsPage),
          pageSize: "25",
        });
        if (requestInsurerFilter !== "ALL") {
          params.set("insurerId", requestInsurerFilter);
        }
        if (requestSearch.trim().length > 0) {
          params.set("q", requestSearch.trim());
        }
        const response = await fetch(`/api/approval-requests?${params.toString()}`, {
          cache: "no-store",
        });
        if (!response.ok) {
          throw new Error(t("errors.loadFailed"));
        }
        const data = (await response.json()) as ListApprovalRequestsResult;
        if (!cancelled) {
          setRequestsData(data);
          setRequestsError(null);
        }
      } catch {
        if (!cancelled) {
          setRequestsError(t("errors.loadFailed"));
        }
      } finally {
        if (!cancelled) {
          setIsLoadingRequests(false);
        }
      }
    }

    void fetchRequests();
    return () => {
      cancelled = true;
    };
  }, [activeTab, requestInsurerFilter, requestSearch, requestsPage, statusFilter, t]);

  useEffect(() => {
    if (activeTab !== "insurers") return;
    let cancelled = false;

    async function fetchInsurers() {
      try {
        const params = new URLSearchParams({
          page: "1",
          pageSize: "100",
          includeInactive: includeInactiveInsurers ? "true" : "false",
        });
        if (insurerSearch.trim().length > 0) {
          params.set("q", insurerSearch.trim());
        }
        const response = await fetch(`/api/insurers?${params.toString()}`, {
          cache: "no-store",
        });
        if (!response.ok) {
          throw new Error(t("errors.loadFailed"));
        }
        const data = (await response.json()) as ListInsurersResult;
        if (!cancelled) {
          setInsurersData(data);
          setInsurersError(null);
          if (!includeInactiveInsurers && insurerSearch.trim().length === 0) {
            setActiveInsurers(data.items.filter((item) => item.active));
          }
        }
      } catch {
        if (!cancelled) {
          setInsurersError(t("errors.loadFailed"));
        }
      } finally {
        if (!cancelled) {
          setIsLoadingInsurers(false);
        }
      }
    }

    void fetchInsurers();
    return () => {
      cancelled = true;
    };
  }, [activeTab, includeInactiveInsurers, insurerSearch, t]);

  useEffect(() => {
    if (!createDialogOpen || patientMode !== "existing" || !canReadPatients) return;
    let cancelled = false;

    async function fetchPatients() {
      try {
        const params = new URLSearchParams({ page: "1", pageSize: "20" });
        if (patientQuery.trim().length > 0) {
          params.set("q", patientQuery.trim());
        }
        const response = await fetch(`/api/patients?${params.toString()}`, {
          cache: "no-store",
        });
        if (!response.ok || cancelled) return;
        const data = (await response.json()) as { items: PatientOption[] };
        if (!cancelled) {
          setPatientOptions(data.items ?? []);
        }
      } catch {
        // Non-blocking search.
      }
    }

    void fetchPatients();
    return () => {
      cancelled = true;
    };
  }, [canReadPatients, createDialogOpen, patientMode, patientQuery]);

  function refreshAllViews() {
    void loadChaseList();
    void loadActiveInsurersForPickers();
    if (activeTab === "requests") {
      void loadRequests();
    }
    if (activeTab === "insurers") {
      void loadInsurers();
    }
  }

  function openApprovalDrawer(approval: ApprovalRequestDto) {
    setSelectedApprovalId(approval.id);
    setDrawerOpen(true);
  }

  async function handleGenerateChaseTasks() {
    if (!canChase || isRunningChaseJob) return;
    setIsRunningChaseJob(true);
    try {
      const response = await fetch("/api/approval-requests/chase-list/run", {
        method: "POST",
      });
      if (!response.ok) {
        toast.error(t("errors.saveFailed"));
        return;
      }
      const result = (await response.json()) as {
        overdueCount: number;
        tasksCreated: number;
      };
      toast.success(
        t("toasts.chaseJobDone", {
          created: result.tasksCreated,
          overdue: result.overdueCount,
        })
      );
      refreshAllViews();
    } catch {
      toast.error(t("errors.saveFailed"));
    } finally {
      setIsRunningChaseJob(false);
    }
  }

  function openCreateRequestDialog() {
    const firstInsurer = activeInsurers[0];
    setPatientMode(canReadPatients ? "existing" : "new");
    setPatientQuery("");
    setSelectedPatientId("");
    setNewPatientName("");
    setNewPatientPhone("");
    setSelectedInsurerId(firstInsurer?.id ?? "");
    setPromisedHours(String(firstInsurer?.defaultTurnaroundHours ?? 48));
    setServiceCode("");
    setInsurerReference("");
    setRequestedAtLocal("");
    setCreateError(null);
    setCreateDialogOpen(true);
  }

  function handleSelectInsurerForRequest(insurerId: string) {
    setSelectedInsurerId(insurerId);
    const insurer = activeInsurers.find((item) => item.id === insurerId);
    if (insurer) {
      setPromisedHours(String(insurer.defaultTurnaroundHours));
    }
  }

  async function handleCreateRequest(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isCreatingRequest) return;
    setCreateError(null);

    if (!selectedInsurerId) {
      setCreateError(t("createDialog.insurerPlaceholder"));
      return;
    }

    const payload: Record<string, unknown> = {
      insurerId: selectedInsurerId,
      serviceCode: serviceCode.trim(),
      promisedTurnaroundHours: Number(promisedHours),
      insurerReference: insurerReference.trim() || null,
    };

    if (patientMode === "existing") {
      if (!selectedPatientId) {
        setCreateError(t("createDialog.patientSearchLabel"));
        return;
      }
      payload.patientId = selectedPatientId;
    } else {
      payload.patient = {
        fullName: newPatientName.trim(),
        phone: newPatientPhone.trim(),
      };
    }

    if (requestedAtLocal.trim().length > 0) {
      const parsed = new Date(requestedAtLocal);
      if (!Number.isNaN(parsed.getTime())) {
        payload.requestedAt = parsed.toISOString();
      }
    }

    setIsCreatingRequest(true);
    try {
      const response = await fetch("/api/approval-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setCreateError(body?.error?.message ?? t("errors.saveFailed"));
        return;
      }

      toast.success(t("toasts.requestCreated"));
      setCreateDialogOpen(false);
      refreshAllViews();
    } catch {
      setCreateError(t("errors.saveFailed"));
    } finally {
      setIsCreatingRequest(false);
    }
  }

  function openCreateInsurerDialog() {
    setEditingInsurer(null);
    setInsurerName("");
    setInsurerContactChannel("");
    setInsurerPortalUrl("");
    setInsurerDefaultTurnaround("48");
    setInsurerActive(true);
    setInsurerFormError(null);
    setInsurerDialogOpen(true);
  }

  function openEditInsurerDialog(insurer: InsurerDto) {
    setEditingInsurer(insurer);
    setInsurerName(insurer.name);
    setInsurerContactChannel(insurer.contactChannel);
    setInsurerPortalUrl(insurer.portalUrl ?? "");
    setInsurerDefaultTurnaround(String(insurer.defaultTurnaroundHours));
    setInsurerActive(insurer.active);
    setInsurerFormError(null);
    setInsurerDialogOpen(true);
  }

  async function handleSaveInsurer(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSavingInsurer) return;
    setInsurerFormError(null);

    const payload = {
      name: insurerName.trim(),
      contactChannel: insurerContactChannel.trim(),
      portalUrl: insurerPortalUrl.trim() || null,
      defaultTurnaroundHours: Number(insurerDefaultTurnaround),
      active: insurerActive,
    };

    setIsSavingInsurer(true);
    try {
      const url = editingInsurer
        ? `/api/insurers/${editingInsurer.id}`
        : "/api/insurers";
      const method = editingInsurer ? "PATCH" : "POST";

      const response = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setInsurerFormError(body?.error?.message ?? t("errors.saveFailed"));
        return;
      }

      toast.success(
        editingInsurer ? t("toasts.insurerUpdated") : t("toasts.insurerCreated")
      );
      setInsurerDialogOpen(false);
      refreshAllViews();
    } catch {
      setInsurerFormError(t("errors.saveFailed"));
    } finally {
      setIsSavingInsurer(false);
    }
  }

  const longestWaitOverall =
    chaseData && chaseData.dailySummaryByInsurer.length > 0
      ? Math.max(...chaseData.dailySummaryByInsurer.map((s) => s.longestWaitHours))
      : 0;

  return (
    <div className="flex flex-col gap-6">
      {/* Page header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">
            {t("pageTitle")}
          </h1>
          <p className="text-sm text-muted-foreground">{t("pageDescription")}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={refreshAllViews}>
            <RefreshCw className="size-4" aria-hidden="true" />
            <span>{t("actions.refresh")}</span>
          </Button>
          {canChase ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isRunningChaseJob}
              onClick={() => void handleGenerateChaseTasks()}
            >
              <PhoneCall className="size-4" aria-hidden="true" />
              <span>
                {isRunningChaseJob
                  ? t("actions.generatingChaseTasks")
                  : t("actions.generateChaseTasks")}
              </span>
            </Button>
          ) : null}
          {canWrite ? (
            <Button type="button" size="sm" onClick={openCreateRequestDialog}>
              <Plus className="size-4" aria-hidden="true" />
              <span>{t("actions.newRequest")}</span>
            </Button>
          ) : null}
        </div>
      </div>

      {/* Zero clinical data guardrail */}
      <Alert className="border-border bg-card">
        <ShieldCheck className="size-4 text-primary" aria-hidden="true" />
        <AlertDescription className="text-xs text-muted-foreground">
          {t("zeroClinicalNotice")}
        </AlertDescription>
      </Alert>

      {/* Daily summary KPI strip + grouped by insurer */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base">{t("summary.title")}</CardTitle>
              <CardDescription>
                {t("summary.subtitle", { date: chaseData?.chaseDate ?? "—" })}
              </CardDescription>
            </div>
            {chaseInsurerFilter !== "ALL" ? (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => setChaseInsurerFilter("ALL")}
              >
                {t("actions.clearFilter")}
              </Button>
            ) : null}
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-lg border border-border bg-muted/30 p-3">
              <div className="text-xs font-medium text-muted-foreground">
                {t("summary.totalOverdue")}
              </div>
              <div className="mt-1 text-2xl font-semibold text-foreground tabular-nums">
                {chaseData?.totalOverdueCount ?? 0}
              </div>
            </div>
            <div className="rounded-lg border border-border bg-muted/30 p-3">
              <div className="text-xs font-medium text-muted-foreground">
                {t("summary.insurersAffected")}
              </div>
              <div className="mt-1 text-2xl font-semibold text-foreground tabular-nums">
                {chaseData?.dailySummaryByInsurer.length ?? 0}
              </div>
            </div>
            <div className="rounded-lg border border-border bg-muted/30 p-3">
              <div className="text-xs font-medium text-muted-foreground">
                {t("summary.longestWait")}
              </div>
              <div className="mt-1 text-2xl font-semibold text-foreground tabular-nums">
                {t("summary.hoursValue", { hours: longestWaitOverall })}
              </div>
            </div>
          </div>

          {chaseData && chaseData.dailySummaryByInsurer.length > 0 ? (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {chaseData.dailySummaryByInsurer.map((summary) => {
                const isSelected = chaseInsurerFilter === summary.insurerId;
                return (
                  <button
                    key={summary.insurerId}
                    type="button"
                    onClick={() => {
                      setActiveTab("chase");
                      setChaseInsurerFilter(isSelected ? "ALL" : summary.insurerId);
                    }}
                    className={`flex flex-col gap-2 rounded-lg border p-3 text-start transition-colors ${
                      isSelected
                        ? "border-primary bg-accent/50"
                        : "border-border bg-card hover:bg-muted/40"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-semibold text-foreground">
                        {summary.insurerName}
                      </span>
                      <StatusBadge
                        tone="destructive"
                        label={t("summary.overdueCount", {
                          count: summary.overdueCount,
                        })}
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums">
                      <span>
                        {t("summary.longestWait")}:{" "}
                        {t("summary.hoursValue", { hours: summary.longestWaitHours })}
                      </span>
                      <span>
                        {t("summary.openTasksToday", {
                          count: summary.openChaseTasksTodayCount,
                        })}
                      </span>
                      <span>
                        {t("summary.completedTasksToday", {
                          count: summary.completedChaseTasksTodayCount,
                        })}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          ) : !isLoadingChase ? (
            <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/30 p-3 text-sm text-muted-foreground">
              <CheckCircle2
                className="size-4 shrink-0 text-[var(--status-success-fg)]"
                aria-hidden="true"
              />
              <span>{t("summary.allClearTitle")}</span>
            </div>
          ) : null}
        </CardContent>
      </Card>

      {/* Workspace tab bar */}
      <div
        role="tablist"
        aria-label={t("pageTitle")}
        className="flex flex-wrap items-center gap-2 border-b border-border pb-2"
      >
        <Button
          type="button"
          role="tab"
          aria-selected={activeTab === "chase"}
          variant={activeTab === "chase" ? "default" : "ghost"}
          size="sm"
          onClick={() => setActiveTab("chase")}
        >
          <AlertTriangle className="size-4" aria-hidden="true" />
          <span>{t("tabs.chaseList")}</span>
          {chaseData ? (
            <Badge
              variant={activeTab === "chase" ? "secondary" : "outline"}
              className="ms-1 tabular-nums"
            >
              {chaseData.totalOverdueCount}
            </Badge>
          ) : null}
        </Button>

        <Button
          type="button"
          role="tab"
          aria-selected={activeTab === "requests"}
          variant={activeTab === "requests" ? "default" : "ghost"}
          size="sm"
          onClick={() => setActiveTab("requests")}
        >
          <FileCheck2 className="size-4" aria-hidden="true" />
          <span>{t("tabs.requests")}</span>
        </Button>

        <Button
          type="button"
          role="tab"
          aria-selected={activeTab === "insurers"}
          variant={activeTab === "insurers" ? "default" : "ghost"}
          size="sm"
          onClick={() => setActiveTab("insurers")}
        >
          <Building2 className="size-4" aria-hidden="true" />
          <span>{t("tabs.insurers")}</span>
        </Button>
      </div>

      {/* TAB 1: OVERDUE CHASE LIST */}
      {activeTab === "chase" ? (
        <Card>
          <CardContent className="p-0">
            {isLoadingChase ? (
              <div className="p-6">
                <LoadingState rows={4} />
              </div>
            ) : chaseError ? (
              <div className="p-6">
                <ErrorState
                  title={t("errors.loadFailed")}
                  description={chaseError}
                  onRetry={() => void loadChaseList()}
                />
              </div>
            ) : !chaseData || chaseData.items.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  icon={CheckCircle2}
                  title={t("empty.chaseListTitle")}
                  description={t("empty.chaseListDescription")}
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t("table.patient")}</TableHead>
                      <TableHead>{t("table.insurer")}</TableHead>
                      <TableHead>{t("table.serviceCode")}</TableHead>
                      <TableHead>{t("table.waiting")}</TableHead>
                      <TableHead>{t("table.status")}</TableHead>
                      <TableHead>{t("table.todayTask")}</TableHead>
                      <TableHead className="text-end">{t("table.actions")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {chaseData.items.map((item) => (
                      <TableRow key={item.id}>
                        <TableCell>
                          <div className="flex flex-col">
                            <span className="font-medium text-foreground">
                              {item.patientName}
                            </span>
                            {item.patientPhoneE164 ? (
                              <span className="text-xs text-muted-foreground">
                                <BidiIsolate>{item.patientPhoneE164}</BidiIsolate>
                              </span>
                            ) : null}
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-col">
                            <span className="font-medium text-foreground">
                              {item.insurerName}
                            </span>
                            <span className="text-xs text-muted-foreground">
                              <BidiIsolate>{item.insurerContactChannel}</BidiIsolate>
                            </span>
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-col gap-0.5">
                            <Badge
                              variant="outline"
                              className="w-fit font-mono text-xs"
                            >
                              <BidiIsolate>{item.serviceCode}</BidiIsolate>
                            </Badge>
                            {item.insurerReference ? (
                              <span className="font-mono text-xs text-muted-foreground">
                                <BidiIsolate>{item.insurerReference}</BidiIsolate>
                              </span>
                            ) : null}
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-col tabular-nums">
                            <span className="font-semibold text-[var(--status-destructive-fg)]">
                              {t("summary.hoursValue", { hours: item.hoursWaiting })}
                            </span>
                            <span className="text-xs text-muted-foreground">
                              {t("table.overdueBy", { hours: item.overdueByHours })} ·{" "}
                              {t("table.promisedHours", {
                                hours: item.promisedTurnaroundHours,
                              })}
                            </span>
                          </div>
                        </TableCell>
                        <TableCell>
                          <StatusBadge
                            tone={getDomainStatusTone(item.status)}
                            label={t(`statuses.${item.status}`)}
                          />
                        </TableCell>
                        <TableCell>
                          {item.todayChaseTask ? (
                            <StatusBadge
                              tone={getDomainStatusTone(item.todayChaseTask.status)}
                              label={t(
                                `chaseTaskStatuses.${item.todayChaseTask.status}`
                              )}
                            />
                          ) : (
                            <StatusBadge
                              tone="neutral"
                              label={t("chaseTaskStatuses.NONE")}
                            />
                          )}
                        </TableCell>
                        <TableCell className="text-end">
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            onClick={() => openApprovalDrawer(item)}
                          >
                            {canChase
                              ? t("actions.logChase")
                              : t("actions.viewDetails")}
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}

      {/* TAB 2: ALL APPROVAL REQUESTS */}
      {activeTab === "requests" ? (
        <Card>
          <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative flex-1">
              <Search
                className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                value={requestSearch}
                onChange={(e) => {
                  setRequestSearch(e.target.value);
                  setRequestsPage(1);
                }}
                placeholder={t("filters.searchPlaceholder")}
                className="ps-9"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Select
                value={statusFilter}
                onValueChange={(value) => {
                  setStatusFilter(value);
                  setRequestsPage(1);
                }}
              >
                <SelectTrigger className="w-40">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="OPEN">{t("statuses.OPEN")}</SelectItem>
                  <SelectItem value="OVERDUE">{t("statuses.OVERDUE")}</SelectItem>
                  <SelectItem value="ALL">{t("statuses.ALL")}</SelectItem>
                  <SelectItem value="REQUESTED">{t("statuses.REQUESTED")}</SelectItem>
                  <SelectItem value="CHASING">{t("statuses.CHASING")}</SelectItem>
                  <SelectItem value="APPROVED">{t("statuses.APPROVED")}</SelectItem>
                  <SelectItem value="REJECTED">{t("statuses.REJECTED")}</SelectItem>
                  <SelectItem value="ABANDONED">{t("statuses.ABANDONED")}</SelectItem>
                </SelectContent>
              </Select>

              <Select
                value={requestInsurerFilter}
                onValueChange={(value) => {
                  setRequestInsurerFilter(value);
                  setRequestsPage(1);
                }}
              >
                <SelectTrigger className="w-48">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">{t("filters.allInsurers")}</SelectItem>
                  {activeInsurers.map((insurer) => (
                    <SelectItem key={insurer.id} value={insurer.id}>
                      {insurer.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </CardHeader>

          <CardContent className="p-0">
            {isLoadingRequests ? (
              <div className="p-6">
                <LoadingState rows={5} />
              </div>
            ) : requestsError ? (
              <div className="p-6">
                <ErrorState
                  title={t("errors.loadFailed")}
                  description={requestsError}
                  onRetry={() => void loadRequests()}
                />
              </div>
            ) : !requestsData || requestsData.items.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  icon={FileCheck2}
                  title={t("empty.requestsTitle")}
                  description={t("empty.requestsDescription")}
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t("table.patient")}</TableHead>
                      <TableHead>{t("table.insurer")}</TableHead>
                      <TableHead>{t("table.serviceCode")}</TableHead>
                      <TableHead>{t("table.waiting")}</TableHead>
                      <TableHead>{t("table.status")}</TableHead>
                      <TableHead className="text-end">{t("table.actions")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {requestsData.items.map((item) => (
                      <TableRow key={item.id}>
                        <TableCell className="font-medium text-foreground">
                          {item.patientName}
                        </TableCell>
                        <TableCell>{item.insurerName}</TableCell>
                        <TableCell>
                          <Badge variant="outline" className="font-mono text-xs">
                            <BidiIsolate>{item.serviceCode}</BidiIsolate>
                          </Badge>
                        </TableCell>
                        <TableCell className="tabular-nums">
                          <div className="flex items-center gap-1.5">
                            <Clock
                              className="size-3.5 text-muted-foreground"
                              aria-hidden="true"
                            />
                            <span
                              className={
                                item.isOverdue
                                  ? "font-semibold text-[var(--status-destructive-fg)]"
                                  : "text-foreground"
                              }
                            >
                              {t("summary.hoursValue", { hours: item.hoursWaiting })}
                            </span>
                            <span className="text-xs text-muted-foreground">
                              / {item.promisedTurnaroundHours}h
                            </span>
                          </div>
                        </TableCell>
                        <TableCell>
                          <StatusBadge
                            tone={getDomainStatusTone(item.status)}
                            label={t(`statuses.${item.status}`)}
                          />
                        </TableCell>
                        <TableCell className="text-end">
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            onClick={() => openApprovalDrawer(item)}
                          >
                            {t("actions.viewDetails")}
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}

      {/* TAB 3: INSURERS DIRECTORY */}
      {activeTab === "insurers" ? (
        <Card>
          <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative flex-1">
              <Search
                className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                value={insurerSearch}
                onChange={(e) => setInsurerSearch(e.target.value)}
                placeholder={t("filters.insurerSearchPlaceholder")}
                className="ps-9"
              />
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  className="size-4 rounded border-input accent-primary"
                  checked={includeInactiveInsurers}
                  onChange={(e) => setIncludeInactiveInsurers(e.target.checked)}
                />
                <span>{t("filters.includeInactive")}</span>
              </label>

              {canManageInsurers ? (
                <Button type="button" size="sm" onClick={openCreateInsurerDialog}>
                  <Plus className="size-4" aria-hidden="true" />
                  <span>{t("actions.newInsurer")}</span>
                </Button>
              ) : null}
            </div>
          </CardHeader>

          <CardContent className="p-0">
            {isLoadingInsurers ? (
              <div className="p-6">
                <LoadingState rows={4} />
              </div>
            ) : insurersError ? (
              <div className="p-6">
                <ErrorState
                  title={t("errors.loadFailed")}
                  description={insurersError}
                  onRetry={() => void loadInsurers()}
                />
              </div>
            ) : !insurersData || insurersData.items.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  icon={Building2}
                  title={t("empty.insurersTitle")}
                  description={t("empty.insurersDescription")}
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t("table.insurer")}</TableHead>
                      <TableHead>{t("table.contactChannel")}</TableHead>
                      <TableHead>{t("table.defaultTurnaround")}</TableHead>
                      <TableHead>{t("table.openRequests")}</TableHead>
                      <TableHead>{t("table.portal")}</TableHead>
                      <TableHead>{t("table.status")}</TableHead>
                      {canManageInsurers ? (
                        <TableHead className="text-end">{t("table.actions")}</TableHead>
                      ) : null}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {insurersData.items.map((insurer) => (
                      <TableRow key={insurer.id}>
                        <TableCell className="font-medium text-foreground">
                          {insurer.name}
                        </TableCell>
                        <TableCell>
                          <BidiIsolate>{insurer.contactChannel}</BidiIsolate>
                        </TableCell>
                        <TableCell className="tabular-nums">
                          {t("summary.hoursValue", {
                            hours: insurer.defaultTurnaroundHours,
                          })}
                        </TableCell>
                        <TableCell className="tabular-nums">
                          {insurer.openApprovalCount}
                        </TableCell>
                        <TableCell>
                          {insurer.portalUrl ? (
                            <Button asChild variant="ghost" size="xs">
                              <a
                                href={insurer.portalUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                <ExternalLink className="size-3.5" aria-hidden="true" />
                                <span>{t("actions.openPortal")}</span>
                              </a>
                            </Button>
                          ) : (
                            <span className="text-muted-foreground">
                              {t("table.noPortal")}
                            </span>
                          )}
                        </TableCell>
                        <TableCell>
                          <StatusBadge
                            tone={insurer.active ? "success" : "neutral"}
                            label={
                              insurer.active
                                ? t("table.activeState")
                                : t("table.inactiveState")
                            }
                          />
                        </TableCell>
                        {canManageInsurers ? (
                          <TableCell className="text-end">
                            <Button
                              type="button"
                              variant="outline"
                              size="xs"
                              onClick={() => openEditInsurerDialog(insurer)}
                            >
                              <Pencil className="size-3.5" aria-hidden="true" />
                              <span>{t("actions.editInsurer")}</span>
                            </Button>
                          </TableCell>
                        ) : null}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}

      {/* Detail & Chase Drawer */}
      <ApprovalDetailDrawer
        approvalId={selectedApprovalId}
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        canWrite={canWrite}
        canChase={canChase}
        onMutated={refreshAllViews}
      />

      {/* New Approval Request Dialog */}
      <Dialog open={createDialogOpen} onOpenChange={setCreateDialogOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader className="text-start">
            <DialogTitle>{t("createDialog.title")}</DialogTitle>
            <DialogDescription>{t("createDialog.description")}</DialogDescription>
          </DialogHeader>

          <form onSubmit={handleCreateRequest} className="flex flex-col gap-4">
            <FieldGroup>
              {canReadPatients ? (
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="xs"
                    variant={patientMode === "existing" ? "default" : "outline"}
                    onClick={() => setPatientMode("existing")}
                  >
                    {t("createDialog.patientModeExisting")}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant={patientMode === "new" ? "default" : "outline"}
                    onClick={() => setPatientMode("new")}
                  >
                    {t("createDialog.patientModeNew")}
                  </Button>
                </div>
              ) : null}

              {patientMode === "existing" ? (
                <Field>
                  <FieldLabel htmlFor="approval-patient-search">
                    {t("createDialog.patientSearchLabel")}
                  </FieldLabel>
                  <Input
                    id="approval-patient-search"
                    value={patientQuery}
                    onChange={(e) => setPatientQuery(e.target.value)}
                    placeholder={t("createDialog.patientSearchPlaceholder")}
                  />
                  <Select
                    value={selectedPatientId}
                    onValueChange={setSelectedPatientId}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder={t("createDialog.patientSearchLabel")} />
                    </SelectTrigger>
                    <SelectContent>
                      {patientOptions.length === 0 ? (
                        <div className="px-3 py-2 text-xs text-muted-foreground">
                          {t("createDialog.noPatientsFound")}
                        </div>
                      ) : (
                        patientOptions.map((patient) => (
                          <SelectItem key={patient.id} value={patient.id}>
                            {patient.fullName}
                            {patient.phoneE164 ? ` · ${patient.phoneE164}` : ""}
                          </SelectItem>
                        ))
                      )}
                    </SelectContent>
                  </Select>
                </Field>
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Field>
                    <FieldLabel htmlFor="approval-new-patient-name">
                      {t("createDialog.patientNameLabel")}
                    </FieldLabel>
                    <Input
                      id="approval-new-patient-name"
                      required
                      value={newPatientName}
                      onChange={(e) => setNewPatientName(e.target.value)}
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="approval-new-patient-phone">
                      {t("createDialog.patientPhoneLabel")}
                    </FieldLabel>
                    <Input
                      id="approval-new-patient-phone"
                      type="tel"
                      required
                      placeholder="+20 100 123 4567"
                      value={newPatientPhone}
                      onChange={(e) => setNewPatientPhone(e.target.value)}
                    />
                  </Field>
                </div>
              )}

              <Field>
                <FieldLabel htmlFor="approval-insurer">
                  {t("createDialog.insurerLabel")}
                </FieldLabel>
                <Select
                  value={selectedInsurerId}
                  onValueChange={handleSelectInsurerForRequest}
                >
                  <SelectTrigger id="approval-insurer">
                    <SelectValue placeholder={t("createDialog.insurerPlaceholder")} />
                  </SelectTrigger>
                  <SelectContent>
                    {activeInsurers.map((insurer) => (
                      <SelectItem key={insurer.id} value={insurer.id}>
                        {insurer.name} ({insurer.defaultTurnaroundHours}h)
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="approval-service-code">
                    {t("createDialog.serviceCodeLabel")}
                  </FieldLabel>
                  <Input
                    id="approval-service-code"
                    required
                    placeholder={t("createDialog.serviceCodePlaceholder")}
                    value={serviceCode}
                    onChange={(e) => setServiceCode(e.target.value)}
                  />
                </Field>

                <Field>
                  <FieldLabel htmlFor="approval-turnaround">
                    {t("createDialog.turnaroundLabel")}
                  </FieldLabel>
                  <Input
                    id="approval-turnaround"
                    type="number"
                    min={1}
                    max={720}
                    required
                    value={promisedHours}
                    onChange={(e) => setPromisedHours(e.target.value)}
                  />
                  <FieldDescription>
                    {t("createDialog.turnaroundHint")}
                  </FieldDescription>
                </Field>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="approval-reference">
                    {t("createDialog.referenceLabel")}
                  </FieldLabel>
                  <Input
                    id="approval-reference"
                    placeholder={t("createDialog.referencePlaceholder")}
                    value={insurerReference}
                    onChange={(e) => setInsurerReference(e.target.value)}
                  />
                </Field>

                <Field>
                  <FieldLabel htmlFor="approval-requested-at">
                    {t("createDialog.requestedAtLabel")}
                  </FieldLabel>
                  <Input
                    id="approval-requested-at"
                    type="datetime-local"
                    value={requestedAtLocal}
                    onChange={(e) => setRequestedAtLocal(e.target.value)}
                  />
                  <FieldDescription>
                    {t("createDialog.requestedAtHint")}
                  </FieldDescription>
                </Field>
              </div>

              {createError ? <FieldError>{createError}</FieldError> : null}
            </FieldGroup>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setCreateDialogOpen(false)}
              >
                {tCommon("cancel")}
              </Button>
              <Button type="submit" disabled={isCreatingRequest}>
                {isCreatingRequest
                  ? t("createDialog.submitting")
                  : t("createDialog.submit")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Insurer Create / Edit Dialog */}
      <Dialog open={insurerDialogOpen} onOpenChange={setInsurerDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader className="text-start">
            <DialogTitle>
              {editingInsurer
                ? t("insurerDialog.editTitle")
                : t("insurerDialog.createTitle")}
            </DialogTitle>
            <DialogDescription>{t("insurerDialog.description")}</DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSaveInsurer} className="flex flex-col gap-4">
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="insurer-name">
                  {t("insurerDialog.nameLabel")}
                </FieldLabel>
                <Input
                  id="insurer-name"
                  required
                  placeholder={t("insurerDialog.namePlaceholder")}
                  value={insurerName}
                  onChange={(e) => setInsurerName(e.target.value)}
                />
              </Field>

              <Field>
                <FieldLabel htmlFor="insurer-channel">
                  {t("insurerDialog.contactChannelLabel")}
                </FieldLabel>
                <Input
                  id="insurer-channel"
                  required
                  placeholder={t("insurerDialog.contactChannelPlaceholder")}
                  value={insurerContactChannel}
                  onChange={(e) => setInsurerContactChannel(e.target.value)}
                />
              </Field>

              <Field>
                <FieldLabel htmlFor="insurer-portal">
                  {t("insurerDialog.portalUrlLabel")}
                </FieldLabel>
                <Input
                  id="insurer-portal"
                  type="url"
                  placeholder={t("insurerDialog.portalUrlPlaceholder")}
                  value={insurerPortalUrl}
                  onChange={(e) => setInsurerPortalUrl(e.target.value)}
                />
              </Field>

              <Field>
                <FieldLabel htmlFor="insurer-turnaround">
                  {t("insurerDialog.defaultTurnaroundLabel")}
                </FieldLabel>
                <Input
                  id="insurer-turnaround"
                  type="number"
                  min={1}
                  max={720}
                  required
                  value={insurerDefaultTurnaround}
                  onChange={(e) => setInsurerDefaultTurnaround(e.target.value)}
                />
              </Field>

              <label className="flex items-center gap-2 text-xs text-foreground">
                <input
                  type="checkbox"
                  className="size-4 rounded border-input accent-primary"
                  checked={insurerActive}
                  onChange={(e) => setInsurerActive(e.target.checked)}
                />
                <span>{t("insurerDialog.activeLabel")}</span>
              </label>

              {insurerFormError ? <FieldError>{insurerFormError}</FieldError> : null}
            </FieldGroup>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setInsurerDialogOpen(false)}
              >
                {tCommon("cancel")}
              </Button>
              <Button type="submit" disabled={isSavingInsurer}>
                {isSavingInsurer
                  ? t("insurerDialog.submitting")
                  : editingInsurer
                    ? t("insurerDialog.submitEdit")
                    : t("insurerDialog.submitCreate")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
