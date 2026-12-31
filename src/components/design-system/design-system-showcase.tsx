"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  ArrowRight,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Inbox,
  MoreHorizontal,
  Package,
  Palette,
  Phone,
  ShieldCheck,
  TrendingUp,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { ClinicShell, type ClinicNavItem } from "@/components/layout/clinic-shell";
import { BidiIsolate } from "@/components/shared/bidi-isolate";
import { CairoTime } from "@/components/shared/cairo-time";
import { DirectionalIcon } from "@/components/shared/directional-icon";
import { EgpAmount } from "@/components/shared/egp-amount";
import { EmptyState } from "@/components/shared/empty-state";
import { ErrorState } from "@/components/shared/error-state";
import { LoadingState } from "@/components/shared/loading-state";
import {
  StatusBadge,
  getDomainStatusTone,
  type ClinicDomainStatus,
} from "@/components/shared/status-badge";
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
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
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

/**
 * Sample UTC timestamp during Cairo DST (UTC+3 -> 6:30 PM / 6:30 م).
 */
const SAMPLE_APPOINTMENT_UTC = "2026-07-15T15:30:00Z";

const SAMPLE_STATUSES: ClinicDomainStatus[] = [
  "BOOKED",
  "CONFIRMED",
  "SCHEDULED",
  "SENT",
  "DELIVERED",
  "READ",
  "FAILED",
  "CANCELLED",
  "NO_SHOW",
  "SEEN",
  "SKIPPED",
];

const COLOR_SWATCHES = [
  {
    name: "Primary",
    token: "--primary",
    swatchClass: "bg-primary text-primary-foreground",
  },
  {
    name: "Background",
    token: "--background",
    swatchClass: "bg-background text-foreground border",
  },
  { name: "Card", token: "--card", swatchClass: "bg-card text-card-foreground border" },
  {
    name: "Secondary",
    token: "--secondary",
    swatchClass: "bg-secondary text-secondary-foreground",
  },
  {
    name: "Accent",
    token: "--accent",
    swatchClass: "bg-accent text-accent-foreground border",
  },
  {
    name: "Destructive",
    token: "--destructive",
    swatchClass: "bg-destructive text-destructive-foreground",
  },
  { name: "Muted", token: "--muted", swatchClass: "bg-muted text-muted-foreground" },
];

const SAMPLE_TABLE_ROWS = [
  {
    id: "apt-1",
    patient: "أحمد محمود / Ahmed Mahmoud",
    phone: "+201001234567",
    timeUtc: "2026-07-15T15:30:00Z",
    feeMinor: 125000,
    status: "CONFIRMED" as ClinicDomainStatus,
  },
  {
    id: "apt-2",
    patient: "سارة علي / Sara Ali",
    phone: "+201112345678",
    timeUtc: "2026-07-15T17:00:00Z",
    feeMinor: 45050,
    status: "SENT" as ClinicDomainStatus,
  },
  {
    id: "apt-3",
    patient: "كريم حسن / Karim Hassan",
    phone: "+201223456789",
    timeUtc: "2026-07-15T18:15:00Z",
    feeMinor: -12050,
    status: "FAILED" as ClinicDomainStatus,
  },
];

interface DemoFormValues {
  patientName: string;
  phone: string;
  email: string;
  channel: string;
  notes: string;
}

/**
 * Interactive design system preview wrapped in `ClinicShell`.
 *
 * Rendered only in development (`/[locale]/design-system`) to visually verify
 * Clinical Calm Teal tokens, IBM Plex typography, Arabic RTL mirroring, bidi
 * isolation, Radix overlays, Sonner toasts, and React Hook Form + Zod 4 validation.
 */
export function DesignSystemShowcase() {
  const tCommon = useTranslations("common");
  const tNav = useTranslations("nav");
  const tStates = useTranslations("states");
  const tValidation = useTranslations("validation");
  const tDs = useTranslations("designSystem");

  const formSchema = z.object({
    patientName: z
      .string()
      .trim()
      .min(2, tValidation("minLength", { min: 2 })),
    phone: z
      .string()
      .trim()
      .regex(/^(\+20|0)1[0125]\d{8}$/, tValidation("invalidPhone")),
    email: z.string().trim().email(tValidation("invalidEmail")),
    channel: z.string().min(1, tValidation("required")),
    notes: z.string(),
  });

  const form = useForm<DemoFormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      patientName: "",
      phone: "",
      email: "",
      channel: "",
      notes: "",
    },
  });

  const navItems: ClinicNavItem[] = [
    {
      href: "/design-system",
      label: tNav("designSystem"),
      icon: Palette,
      badge: "Dev",
    },
    { href: "/desk", label: tNav("desk"), icon: ClipboardList, badge: 12 },
    { href: "/appointments", label: tNav("appointments"), icon: Calendar },
    { href: "/materials", label: tNav("materials"), icon: Package },
    { href: "/insurance", label: tNav("insurance"), icon: ShieldCheck },
    { href: "/measurement", label: tNav("measurement"), icon: TrendingUp },
  ];

  function onSubmit() {
    toast.success(tDs("actions.formValidToast"));
  }

  return (
    <ClinicShell
      clinicName={tDs("demoClinicName")}
      navItems={navItems}
      userSlot={
        <Badge variant="secondary" className="hidden sm:inline-flex">
          {tDs("devOnlyBadge")}
        </Badge>
      }
    >
      {/* Page header */}
      <section className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-2xl font-semibold leading-[1.35] text-foreground">
            {tDs("pageTitle")}
          </h2>
          <Badge variant="outline">{tDs("devOnlyBadge")}</Badge>
        </div>
        <p className="text-sm leading-[1.6] text-muted-foreground">
          {tDs("pageDescription")}
        </p>
      </section>

      {/* Color tokens */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg font-semibold leading-[1.4]">
            {tDs("sections.colors")}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
            {COLOR_SWATCHES.map((swatch) => (
              <div
                key={swatch.token}
                className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3"
              >
                <div
                  className={`flex h-12 items-center justify-center rounded-md text-xs font-semibold ${swatch.swatchClass}`}
                >
                  Aa
                </div>
                <div className="flex flex-col gap-0.5">
                  <span className="text-xs font-semibold text-foreground">
                    {swatch.name}
                  </span>
                  <BidiIsolate className="font-mono text-[11px] text-muted-foreground">
                    {swatch.token}
                  </BidiIsolate>
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Typography scale */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg font-semibold leading-[1.4]">
            {tDs("sections.typography")}
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <span className="text-xs font-medium text-muted-foreground">
              Page Title · 24px / 1.35
            </span>
            <p className="text-2xl font-semibold leading-[1.35]">
              {tCommon("foundationReadyTitle")}
            </p>
          </div>
          <Separator />
          <div className="flex flex-col gap-1">
            <span className="text-xs font-medium text-muted-foreground">
              Section Heading · 18px / 1.4
            </span>
            <p className="text-lg font-semibold leading-[1.4]">
              {tDs("sections.bidi")}
            </p>
          </div>
          <Separator />
          <div className="flex flex-col gap-1">
            <span className="text-xs font-medium text-muted-foreground">
              Card Title · 16px / 1.45
            </span>
            <p className="text-base font-semibold leading-[1.45]">
              {tDs("demoClinicName")}
            </p>
          </div>
          <Separator />
          <div className="flex flex-col gap-1">
            <span className="text-xs font-medium text-muted-foreground">
              Body · 14px / 1.6
            </span>
            <p className="text-sm leading-[1.6] text-muted-foreground">
              {tCommon("foundationReadyDescription")}
            </p>
          </div>
        </CardContent>
      </Card>

      {/* Bidi isolation, Cairo time, EGP, phone, and Table */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg font-semibold leading-[1.4]">
            {tDs("sections.bidi")}
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          <div className="grid gap-3 md:grid-cols-2">
            <div className="flex flex-col gap-2 rounded-lg border border-border bg-background p-4 text-sm leading-[1.6]">
              <p>
                {tDs("bidiExamples.appointmentSentencePrefix")}{" "}
                <strong className="font-semibold text-foreground">
                  <CairoTime value={SAMPLE_APPOINTMENT_UTC} mode="dateTime" />
                </strong>{" "}
                {tDs("bidiExamples.appointmentSentenceMiddle")}{" "}
                <BidiIsolate className="font-medium text-primary">
                  {formatPhoneDisplay("+201001234567")}
                </BidiIsolate>
                .
              </p>
              <p>
                {tDs("bidiExamples.invoiceSentencePrefix")}{" "}
                <strong className="font-semibold text-foreground">
                  <EgpAmount amountMinor={125000} />
                </strong>{" "}
                — {tDs("bidiExamples.adjustmentSentencePrefix")}{" "}
                <strong className="font-semibold text-status-destructive-fg">
                  <EgpAmount amountMinor={-12050} />
                </strong>
                .
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3 rounded-lg border border-border bg-background p-4 text-sm">
              <div className="flex flex-col gap-1">
                <span className="text-xs text-muted-foreground">
                  {tDs("bidiExamples.phoneLabel")}
                </span>
                <BidiIsolate className="font-medium">
                  {formatPhoneDisplay("+201001234567")}
                </BidiIsolate>
              </div>
              <div className="flex flex-col gap-1">
                <span className="text-xs text-muted-foreground">
                  {tDs("bidiExamples.cairoTimeLabel")}
                </span>
                <CairoTime value={SAMPLE_APPOINTMENT_UTC} mode="time" />
              </div>
              <div className="flex flex-col gap-1">
                <span className="text-xs text-muted-foreground">
                  {tDs("bidiExamples.egpPositiveLabel")}
                </span>
                <EgpAmount amountMinor={125000} className="font-medium" />
              </div>
              <div className="flex flex-col gap-1">
                <span className="text-xs text-muted-foreground">
                  {tDs("bidiExamples.egpNegativeLabel")}
                </span>
                <EgpAmount
                  amountMinor={-12050}
                  className="font-medium text-status-destructive-fg"
                />
              </div>
            </div>
          </div>

          <div className="overflow-x-auto rounded-lg border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{tDs("table.patient")}</TableHead>
                  <TableHead>{tDs("table.phone")}</TableHead>
                  <TableHead>{tDs("table.time")}</TableHead>
                  <TableHead>{tDs("table.amount")}</TableHead>
                  <TableHead>{tDs("table.status")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {SAMPLE_TABLE_ROWS.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="font-medium">{row.patient}</TableCell>
                    <TableCell>
                      <span className="inline-flex items-center gap-1.5">
                        <Phone
                          className="size-3.5 text-muted-foreground"
                          aria-hidden="true"
                        />
                        <BidiIsolate>{formatPhoneDisplay(row.phone)}</BidiIsolate>
                      </span>
                    </TableCell>
                    <TableCell>
                      <CairoTime value={row.timeUtc} mode="dateTime" />
                    </TableCell>
                    <TableCell>
                      <EgpAmount amountMinor={row.feeMinor} />
                    </TableCell>
                    <TableCell>
                      <StatusBadge
                        tone={getDomainStatusTone(row.status)}
                        label={tCommon(`statuses.${row.status}`)}
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {/* Semantic status badges */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg font-semibold leading-[1.4]">
            {tDs("sections.statuses")}
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {SAMPLE_STATUSES.map((status) => (
            <StatusBadge
              key={status}
              tone={getDomainStatusTone(status)}
              label={tCommon(`statuses.${status}`)}
            />
          ))}
        </CardContent>
      </Card>

      {/* Interactive buttons, Dialog, DropdownMenu, Toasts, Alert */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg font-semibold leading-[1.4]">
            {tDs("sections.components")}
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <Button type="button">
              {tCommon("save")}
              <DirectionalIcon icon={ArrowRight} data-icon="inline-end" />
            </Button>
            <Button type="button" variant="secondary">
              <CheckCircle2 data-icon="inline-start" aria-hidden="true" />
              {tCommon("statuses.CONFIRMED")}
            </Button>
            <Button type="button" variant="outline">
              {tCommon("cancel")}
            </Button>
            <Button type="button" variant="destructive">
              {tCommon("statuses.CANCELLED")}
            </Button>

            <Dialog>
              <DialogTrigger asChild>
                <Button type="button" variant="outline">
                  {tDs("actions.openDialog")}
                </Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>{tDs("actions.dialogTitle")}</DialogTitle>
                  <DialogDescription>
                    {tDs("actions.dialogDescription")}
                  </DialogDescription>
                </DialogHeader>
                <DialogFooter>
                  <DialogClose asChild>
                    <Button type="button" variant="outline">
                      {tCommon("cancel")}
                    </Button>
                  </DialogClose>
                  <DialogClose asChild>
                    <Button
                      type="button"
                      onClick={() => toast.success(tDs("actions.toastSuccessMessage"))}
                    >
                      {tCommon("save")}
                    </Button>
                  </DialogClose>
                </DialogFooter>
              </DialogContent>
            </Dialog>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="outline">
                  <MoreHorizontal data-icon="inline-start" aria-hidden="true" />
                  {tDs("actions.moreOptions")}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuGroup>
                  <DropdownMenuItem onSelect={() => toast(tDs("actions.optionView"))}>
                    {tDs("actions.optionView")}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => toast(tDs("actions.optionExport"))}>
                    {tDs("actions.optionExport")}
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>

            <Button
              type="button"
              variant="secondary"
              onClick={() => toast.success(tDs("actions.toastSuccessMessage"))}
            >
              {tDs("actions.triggerSuccessToast")}
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => toast.error(tDs("actions.toastErrorMessage"))}
            >
              {tDs("actions.triggerErrorToast")}
            </Button>
          </div>

          <Alert className="border-status-info-border bg-status-info-bg text-status-info-fg">
            <CheckCircle2 aria-hidden="true" />
            <AlertTitle>{tCommon("foundationReadyTitle")}</AlertTitle>
            <AlertDescription className="text-status-info-fg/90">
              {tCommon("foundationReadyDescription")}
            </AlertDescription>
          </Alert>
        </CardContent>
      </Card>

      {/* Form validation demo */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg font-semibold leading-[1.4]">
            {tDs("sections.form")}
          </CardTitle>
          <CardDescription>{tDs("form.phoneDescription")}</CardDescription>
        </CardHeader>
        <CardContent>
          <form
            onSubmit={form.handleSubmit(onSubmit)}
            noValidate
            className="flex max-w-xl flex-col gap-5"
          >
            <FieldGroup>
              <Field
                data-invalid={Boolean(form.formState.errors.patientName) || undefined}
              >
                <FieldLabel htmlFor="ds-patient-name">
                  {tDs("form.patientNameLabel")}
                </FieldLabel>
                <Input
                  id="ds-patient-name"
                  placeholder={tDs("form.patientNamePlaceholder")}
                  aria-invalid={Boolean(form.formState.errors.patientName)}
                  {...form.register("patientName")}
                />
                {form.formState.errors.patientName ? (
                  <FieldError errors={[form.formState.errors.patientName]} />
                ) : null}
              </Field>

              <Field data-invalid={Boolean(form.formState.errors.phone) || undefined}>
                <FieldLabel htmlFor="ds-phone">{tDs("form.phoneLabel")}</FieldLabel>
                <Input
                  id="ds-phone"
                  type="tel"
                  placeholder={tDs("form.phonePlaceholder")}
                  aria-invalid={Boolean(form.formState.errors.phone)}
                  {...form.register("phone")}
                />
                <FieldDescription>{tDs("form.phoneDescription")}</FieldDescription>
                {form.formState.errors.phone ? (
                  <FieldError errors={[form.formState.errors.phone]} />
                ) : null}
              </Field>

              <Field data-invalid={Boolean(form.formState.errors.email) || undefined}>
                <FieldLabel htmlFor="ds-email">{tDs("form.emailLabel")}</FieldLabel>
                <Input
                  id="ds-email"
                  type="email"
                  placeholder={tDs("form.emailPlaceholder")}
                  aria-invalid={Boolean(form.formState.errors.email)}
                  {...form.register("email")}
                />
                {form.formState.errors.email ? (
                  <FieldError errors={[form.formState.errors.email]} />
                ) : null}
              </Field>

              <Controller
                control={form.control}
                name="channel"
                render={({ field, fieldState }) => (
                  <Field data-invalid={fieldState.invalid || undefined}>
                    <FieldLabel htmlFor="ds-channel">
                      {tDs("form.channelLabel")}
                    </FieldLabel>
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger
                        id="ds-channel"
                        className="w-full"
                        aria-invalid={fieldState.invalid}
                      >
                        <SelectValue placeholder={tDs("form.channelPlaceholder")} />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          <SelectItem value="whatsapp">
                            {tDs("form.channelWhatsapp")}
                          </SelectItem>
                          <SelectItem value="phone">
                            {tDs("form.channelPhone")}
                          </SelectItem>
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                    {fieldState.error ? (
                      <FieldError errors={[fieldState.error]} />
                    ) : null}
                  </Field>
                )}
              />

              <Field>
                <FieldLabel htmlFor="ds-notes">{tDs("form.notesLabel")}</FieldLabel>
                <Textarea
                  id="ds-notes"
                  placeholder={tDs("form.notesPlaceholder")}
                  {...form.register("notes")}
                />
              </Field>
            </FieldGroup>

            <div>
              <Button type="submit">{tDs("actions.submitForm")}</Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Loading, Empty, and Error states */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg font-semibold leading-[1.4]">
            {tDs("sections.states")}
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          <div className="grid gap-4 md:grid-cols-2">
            <LoadingState variant="spinner" label={tStates("loading")} />
            <LoadingState variant="skeleton" label={tStates("loading")} rows={2} />
          </div>
          <EmptyState
            icon={Inbox}
            title={tStates("emptyTitle")}
            description={tStates("emptyDescription")}
            action={
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => toast(tStates("emptyTitle"))}
              >
                {tCommon("retry")}
              </Button>
            }
          />
          <ErrorState
            title={tStates("errorTitle")}
            description={tStates("errorDescription")}
            requestId="req_01JCF98X2K4M"
            onRetry={() => toast(tCommon("retry"))}
          />
        </CardContent>
      </Card>
    </ClinicShell>
  );
}
