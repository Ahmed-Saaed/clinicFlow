"use client";

import { useRef, useState, type ChangeEvent } from "react";
import { Download, FileSpreadsheet, RotateCcw, Upload } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { BidiIsolate } from "@/components/shared/bidi-isolate";
import { CairoTime } from "@/components/shared/cairo-time";
import { StatusBadge, type StatusTone } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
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
  CsvImportResult,
  CsvImportRowStatus,
} from "@/server/services/appointment.service";

const ROW_STATUS_TONE: Record<CsvImportRowStatus, StatusTone> = {
  ready: "info",
  created: "success",
  duplicate: "warning",
  tombstoned: "destructive",
  invalid: "destructive",
};

export interface CsvImportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sampleDate: string;
  onImported: () => void;
}

/**
 * Two-step CSV batch import dialog:
 * 1. Upload a `.csv` file (or paste rows / download a UTF-8 BOM sample template).
 * 2. Preview E.164 normalization, Cairo time parsing, tombstone checks, and duplicates.
 * 3. Commit valid non-duplicate rows in a single clinic-scoped transaction.
 */
export function CsvImportDialog({
  open,
  onOpenChange,
  sampleDate,
  onImported,
}: CsvImportDialogProps) {
  const t = useTranslations("appointments");
  const tCommon = useTranslations("common");
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [csvText, setCsvText] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [preview, setPreview] = useState<CsvImportResult | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  function resetState() {
    setCsvText("");
    setFileName(null);
    setPreview(null);
    setErrorMessage(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }

  function handleClose(nextOpen: boolean) {
    if (!nextOpen) {
      resetState();
    }
    onOpenChange(nextOpen);
  }

  async function handleFileSelect(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }

    setErrorMessage(null);
    setPreview(null);
    setFileName(file.name);
    const text = await file.text();
    setCsvText(text);
  }

  function handleDownloadSample() {
    const sampleRows = [
      "patient_name,phone,date,time,duration,doctor,branch,locale,notes",
      `Mariam Hassan,01001234567,${sampleDate},10:00,30,Dr. Karim Nabil,Maadi,AR,Morning desk slot`,
      `Omar El-Sayed,+201112223344,${sampleDate},11:30,30,Dr. Karim Nabil,Maadi,EN,Follow-up visit`,
      `سارة علي,01223334455,${sampleDate},02:00 م,45,د. نادية فؤاد,مدينة نصر,AR,تأكيد قبل الموعد`,
    ];
    // Prepend UTF-8 BOM so Microsoft Excel renders Arabic text cleanly.
    const blob = new Blob([`\uFEFF${sampleRows.join("\r\n")}`], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `clinicflow-appointments-sample-${sampleDate}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  async function runImport(mode: "preview" | "commit") {
    if (csvText.trim().length === 0 || isLoading) {
      return;
    }

    setIsLoading(true);
    setErrorMessage(null);

    try {
      const response = await fetch("/api/appointments/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ csvText, mode }),
      });

      const payload = (await response.json()) as CsvImportResult & {
        error?: { message?: string };
      };

      if (!response.ok) {
        setErrorMessage(
          payload.error?.message ??
            (mode === "preview" ? t("import.previewError") : t("import.commitError"))
        );
        return;
      }

      setPreview(payload);

      if (mode === "commit") {
        toast.success(
          t("toasts.importCompleted", {
            created: payload.createdCount,
            duplicates: payload.duplicateCount,
          })
        );
        onImported();
      }
    } catch {
      setErrorMessage(
        mode === "preview" ? t("import.previewError") : t("import.commitError")
      );
    } finally {
      setIsLoading(false);
    }
  }

  const isCommitted = preview?.mode === "commit";

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="flex max-h-[90vh] flex-col overflow-hidden sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileSpreadsheet className="size-5 text-primary" aria-hidden="true" />
            <span>{t("import.title")}</span>
          </DialogTitle>
          <DialogDescription>{t("import.description")}</DialogDescription>
        </DialogHeader>

        <div className="flex flex-1 flex-col gap-4 overflow-y-auto py-1">
          {errorMessage ? (
            <div
              role="alert"
              className="rounded-md border border-status-destructive-border bg-status-destructive-bg px-3 py-2 text-sm text-status-destructive-fg"
            >
              {errorMessage}
            </div>
          ) : null}

          {!preview ? (
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed border-border bg-muted/40 p-4">
                <div className="flex flex-wrap items-center gap-3">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".csv,text/csv"
                    onChange={handleFileSelect}
                    className="sr-only"
                    id="csv-file-upload"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Upload data-icon="inline-start" aria-hidden="true" />
                    <span>{t("import.uploadFileLabel")}</span>
                  </Button>
                  {fileName ? (
                    <span className="text-sm font-medium text-foreground">
                      <BidiIsolate>{fileName}</BidiIsolate>
                    </span>
                  ) : null}
                </div>

                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleDownloadSample}
                >
                  <Download data-icon="inline-start" aria-hidden="true" />
                  <span>{t("import.downloadSample")}</span>
                </Button>
              </div>

              <Field>
                <FieldLabel htmlFor="csv-paste-input">
                  {t("import.pasteLabel")}
                </FieldLabel>
                <Textarea
                  id="csv-paste-input"
                  rows={7}
                  value={csvText}
                  onChange={(event) => setCsvText(event.target.value)}
                  placeholder={t("import.pastePlaceholder")}
                  className="font-mono text-xs"
                />
                <FieldDescription>{t("import.supportedColumns")}</FieldDescription>
              </Field>
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                <div className="rounded-lg border border-border bg-card p-3">
                  <p className="text-xs text-muted-foreground">
                    {t("import.summaryTotal")}
                  </p>
                  <p className="text-lg font-semibold tabular-nums text-foreground">
                    {preview.totalRows}
                  </p>
                </div>
                <div className="rounded-lg border border-status-info-border bg-status-info-bg p-3">
                  <p className="text-xs text-status-info-fg">
                    {isCommitted
                      ? t("import.summaryCreated")
                      : t("import.summaryReady")}
                  </p>
                  <p className="text-lg font-semibold tabular-nums text-status-info-fg">
                    {isCommitted ? preview.createdCount : preview.readyCount}
                  </p>
                </div>
                <div className="rounded-lg border border-status-warning-border bg-status-warning-bg p-3">
                  <p className="text-xs text-status-warning-fg">
                    {t("import.summaryDuplicates")}
                  </p>
                  <p className="text-lg font-semibold tabular-nums text-status-warning-fg">
                    {preview.duplicateCount}
                  </p>
                </div>
                <div className="rounded-lg border border-status-destructive-border bg-status-destructive-bg p-3">
                  <p className="text-xs text-status-destructive-fg">
                    {t("import.summaryTombstoned")}
                  </p>
                  <p className="text-lg font-semibold tabular-nums text-status-destructive-fg">
                    {preview.tombstonedCount}
                  </p>
                </div>
                <div className="rounded-lg border border-status-destructive-border bg-status-destructive-bg p-3">
                  <p className="text-xs text-status-destructive-fg">
                    {t("import.summaryInvalid")}
                  </p>
                  <p className="text-lg font-semibold tabular-nums text-status-destructive-fg">
                    {preview.invalidCount}
                  </p>
                </div>
              </div>

              {!isCommitted && preview.readyCount === 0 ? (
                <div className="rounded-md border border-status-warning-border bg-status-warning-bg px-3 py-2 text-sm text-status-warning-fg">
                  {t("import.noReadyRows")}
                </div>
              ) : null}

              <div className="max-h-72 overflow-auto rounded-lg border border-border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-16 text-start">
                        {t("import.columns.row")}
                      </TableHead>
                      <TableHead className="text-start">
                        {t("import.columns.status")}
                      </TableHead>
                      <TableHead className="text-start">
                        {t("import.columns.patient")}
                      </TableHead>
                      <TableHead className="text-start">
                        {t("import.columns.phone")}
                      </TableHead>
                      <TableHead className="text-start">
                        {t("import.columns.time")}
                      </TableHead>
                      <TableHead className="text-start">
                        {t("import.columns.details")}
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {preview.rows.map((row) => (
                      <TableRow key={row.rowNumber}>
                        <TableCell className="tabular-nums text-muted-foreground">
                          {row.rowNumber}
                        </TableCell>
                        <TableCell>
                          <StatusBadge
                            tone={ROW_STATUS_TONE[row.status]}
                            label={t(`import.rowStatuses.${row.status}`)}
                          />
                        </TableCell>
                        <TableCell className="font-medium">
                          {row.patientName || "—"}
                        </TableCell>
                        <TableCell>
                          {row.phoneE164 ? (
                            <BidiIsolate>
                              {formatPhoneDisplay(row.phoneE164)}
                            </BidiIsolate>
                          ) : (
                            "—"
                          )}
                        </TableCell>
                        <TableCell>
                          {row.startsAt ? (
                            <CairoTime value={row.startsAt} mode="dateTime" />
                          ) : (
                            "—"
                          )}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {row.reason ??
                            ([row.doctorName, row.branchName]
                              .filter(Boolean)
                              .join(" · ") ||
                              "—")}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>
          )}
        </div>

        <DialogFooter className="gap-2">
          {preview ? (
            <Button
              type="button"
              variant="outline"
              onClick={resetState}
              disabled={isLoading}
            >
              <RotateCcw data-icon="inline-start" aria-hidden="true" />
              <span>{t("import.resetButton")}</span>
            </Button>
          ) : (
            <Button
              type="button"
              variant="outline"
              onClick={() => handleClose(false)}
              disabled={isLoading}
            >
              {tCommon("cancel")}
            </Button>
          )}

          {!preview ? (
            <Button
              type="button"
              disabled={csvText.trim().length === 0 || isLoading}
              onClick={() => runImport("preview")}
            >
              {isLoading ? t("import.previewing") : t("import.previewButton")}
            </Button>
          ) : isCommitted ? (
            <Button type="button" onClick={() => handleClose(false)}>
              {tCommon("close")}
            </Button>
          ) : (
            <Button
              type="button"
              disabled={preview.readyCount === 0 || isLoading}
              onClick={() => runImport("commit")}
            >
              {isLoading
                ? t("import.committing")
                : t("import.commitButton", { count: preview.readyCount })}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
