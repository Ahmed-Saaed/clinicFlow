"use client";

import { useEffect, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { Plus } from "lucide-react";
import { Controller, useForm } from "react-hook-form";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { z } from "zod";
import { Button } from "@/components/ui/button";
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
import { Textarea } from "@/components/ui/textarea";
import { CLINIC_TIMEZONE } from "@/lib/format/time";
import type { AppointmentDto, DoctorDto } from "@/server/services/appointment.service";

const NO_DOCTOR_VALUE = "__none__";
const NO_DURATION_VALUE = "__none__";

const appointmentFormSchema = z.object({
  patientName: z.string().trim().min(2).max(120),
  patientPhone: z.string().trim().min(6).max(32),
  preferredLocale: z.enum(["AR", "EN"]),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  time: z.string().regex(/^\d{2}:\d{2}$/),
  durationMinutes: z.string(),
  doctorId: z.string(),
  branchName: z.string().trim().max(120),
  operationalNotes: z.string().trim().max(500),
});

type AppointmentFormValues = z.infer<typeof appointmentFormSchema>;

/**
 * Extracts Cairo local `YYYY-MM-DD` and `HH:mm` strings from a UTC ISO timestamp
 * so the edit dialog pre-fills the clinic's local date and time accurately.
 */
function extractCairoDateAndTime(isoUtc: string): {
  date: string;
  time: string;
} {
  const dateObj = new Date(isoUtc);
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: CLINIC_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(dateObj);

  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  const hour = get("hour") === "24" ? "00" : get("hour");

  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    time: `${hour}:${get("minute")}`,
  };
}

function computeDurationMinutes(startsAt: string, endsAt: string | null): string {
  if (!endsAt) {
    return NO_DURATION_VALUE;
  }
  const diffMin = Math.round(
    (new Date(endsAt).getTime() - new Date(startsAt).getTime()) / 60_000
  );
  if ([15, 30, 45, 60].includes(diffMin)) {
    return String(diffMin);
  }
  return NO_DURATION_VALUE;
}

export interface AppointmentFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  appointment: AppointmentDto | null;
  defaultDate: string;
  doctors: DoctorDto[];
  onDoctorCreated: (doctor: DoctorDto) => void;
  onSaved: () => void;
}

/**
 * Modal form for creating a manual appointment or editing/rescheduling an existing one.
 * Uses React Hook Form + Zod 4 with Africa/Cairo date and time inputs.
 */
export function AppointmentFormDialog({
  open,
  onOpenChange,
  appointment,
  defaultDate,
  doctors,
  onDoctorCreated,
  onSaved,
}: AppointmentFormDialogProps) {
  const t = useTranslations("appointments");
  const tCommon = useTranslations("common");
  const tValidation = useTranslations("validation");

  const isEditing = appointment !== null;
  const [serverError, setServerError] = useState<string | null>(null);
  const [showNewDoctorInput, setShowNewDoctorInput] = useState(false);
  const [newDoctorName, setNewDoctorName] = useState("");
  const [isAddingDoctor, setIsAddingDoctor] = useState(false);

  const form = useForm<AppointmentFormValues>({
    resolver: zodResolver(appointmentFormSchema) as never,
    defaultValues: {
      patientName: "",
      patientPhone: "",
      preferredLocale: "AR",
      date: defaultDate,
      time: "10:00",
      durationMinutes: "30",
      doctorId: NO_DOCTOR_VALUE,
      branchName: "",
      operationalNotes: "",
    },
  });

  function handleDialogOpenChange(nextOpen: boolean) {
    if (!nextOpen) {
      setServerError(null);
      setShowNewDoctorInput(false);
      setNewDoctorName("");
    }
    onOpenChange(nextOpen);
  }

  useEffect(() => {
    if (!open) {
      return;
    }

    if (appointment) {
      const { date, time } = extractCairoDateAndTime(appointment.startsAt);
      form.reset({
        patientName: appointment.patient.fullName,
        patientPhone: appointment.patient.phoneE164 ?? "",
        preferredLocale: appointment.patient.preferredLocale,
        date,
        time,
        durationMinutes: computeDurationMinutes(
          appointment.startsAt,
          appointment.endsAt
        ),
        doctorId: appointment.doctor?.id ?? NO_DOCTOR_VALUE,
        branchName: appointment.branchName ?? "",
        operationalNotes: appointment.operationalNotes ?? "",
      });
    } else {
      form.reset({
        patientName: "",
        patientPhone: "",
        preferredLocale: "AR",
        date: defaultDate,
        time: "10:00",
        durationMinutes: "30",
        doctorId: NO_DOCTOR_VALUE,
        branchName: "",
        operationalNotes: "",
      });
    }
  }, [open, appointment, defaultDate, form]);

  async function handleQuickAddDoctor() {
    const trimmed = newDoctorName.trim();
    if (trimmed.length < 2 || isAddingDoctor) {
      return;
    }

    setIsAddingDoctor(true);
    try {
      const response = await fetch("/api/doctors", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ displayName: trimmed }),
      });

      const payload = (await response.json()) as {
        doctor?: DoctorDto;
        error?: { message?: string };
      };

      if (!response.ok || !payload.doctor) {
        toast.error(payload.error?.message ?? t("errors.doctorCreateFailed"));
        return;
      }

      onDoctorCreated(payload.doctor);
      form.setValue("doctorId", payload.doctor.id);
      setNewDoctorName("");
      setShowNewDoctorInput(false);
      toast.success(t("toasts.doctorCreated"));
    } catch {
      toast.error(t("errors.doctorCreateFailed"));
    } finally {
      setIsAddingDoctor(false);
    }
  }

  async function onSubmit(values: AppointmentFormValues) {
    setServerError(null);

    const doctorId = values.doctorId === NO_DOCTOR_VALUE ? null : values.doctorId;
    const durationMinutes =
      values.durationMinutes === NO_DURATION_VALUE
        ? null
        : Number(values.durationMinutes);

    try {
      const url = isEditing
        ? `/api/appointments/${appointment.id}`
        : "/api/appointments";
      const method = isEditing ? "PATCH" : "POST";

      const body = isEditing
        ? {
            date: values.date,
            time: values.time,
            durationMinutes,
            doctorId,
            branchName: values.branchName || null,
            operationalNotes: values.operationalNotes || null,
          }
        : {
            patientName: values.patientName,
            patientPhone: values.patientPhone,
            preferredLocale: values.preferredLocale,
            date: values.date,
            time: values.time,
            durationMinutes,
            doctorId,
            branchName: values.branchName || null,
            operationalNotes: values.operationalNotes || null,
          };

      const response = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      const payload = (await response.json()) as {
        error?: { message?: string };
      };

      if (!response.ok) {
        setServerError(payload.error?.message ?? t("errors.saveFailed"));
        return;
      }

      toast.success(isEditing ? t("toasts.updated") : t("toasts.created"));
      onOpenChange(false);
      onSaved();
    } catch {
      setServerError(t("errors.saveFailed"));
    }
  }

  const {
    register,
    control,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = form;

  return (
    <Dialog open={open} onOpenChange={handleDialogOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {isEditing ? t("form.editTitle") : t("form.createTitle")}
          </DialogTitle>
          <DialogDescription>
            {isEditing ? t("form.editDescription") : t("form.createDescription")}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4">
          {serverError ? (
            <div
              role="alert"
              className="rounded-md border border-status-destructive-border bg-status-destructive-bg px-3 py-2 text-sm text-status-destructive-fg"
            >
              {serverError}
            </div>
          ) : null}

          <FieldGroup>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field data-invalid={Boolean(errors.patientName)}>
                <FieldLabel htmlFor="appt-patient-name">
                  {t("form.patientNameLabel")}
                </FieldLabel>
                <Input
                  id="appt-patient-name"
                  placeholder={t("form.patientNamePlaceholder")}
                  disabled={isEditing}
                  aria-invalid={Boolean(errors.patientName)}
                  {...register("patientName")}
                />
                {errors.patientName ? (
                  <FieldError>{tValidation("minLength", { min: 2 })}</FieldError>
                ) : null}
              </Field>

              <Field data-invalid={Boolean(errors.patientPhone)}>
                <FieldLabel htmlFor="appt-patient-phone">
                  {t("form.patientPhoneLabel")}
                </FieldLabel>
                <Input
                  id="appt-patient-phone"
                  type="tel"
                  placeholder={t("form.patientPhonePlaceholder")}
                  disabled={isEditing}
                  aria-invalid={Boolean(errors.patientPhone)}
                  {...register("patientPhone")}
                />
                {!isEditing ? (
                  <FieldDescription>
                    {t("form.patientPhoneDescription")}
                  </FieldDescription>
                ) : null}
                {errors.patientPhone ? (
                  <FieldError>{tValidation("invalidPhone")}</FieldError>
                ) : null}
              </Field>
            </div>

            {!isEditing ? (
              <Field>
                <FieldLabel htmlFor="appt-locale">
                  {t("form.preferredLocaleLabel")}
                </FieldLabel>
                <Controller
                  control={control}
                  name="preferredLocale"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger id="appt-locale">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="AR">{t("form.localeArabic")}</SelectItem>
                        <SelectItem value="EN">{t("form.localeEnglish")}</SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                />
              </Field>
            ) : null}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <Field data-invalid={Boolean(errors.date)}>
                <FieldLabel htmlFor="appt-date">{t("form.dateLabel")}</FieldLabel>
                <Input
                  id="appt-date"
                  type="date"
                  aria-invalid={Boolean(errors.date)}
                  {...register("date")}
                />
                {errors.date ? (
                  <FieldError>{tValidation("required")}</FieldError>
                ) : null}
              </Field>

              <Field data-invalid={Boolean(errors.time)}>
                <FieldLabel htmlFor="appt-time">{t("form.timeLabel")}</FieldLabel>
                <Input
                  id="appt-time"
                  type="time"
                  aria-invalid={Boolean(errors.time)}
                  {...register("time")}
                />
                {errors.time ? (
                  <FieldError>{tValidation("required")}</FieldError>
                ) : null}
              </Field>

              <Field>
                <FieldLabel htmlFor="appt-duration">
                  {t("form.durationLabel")}
                </FieldLabel>
                <Controller
                  control={control}
                  name="durationMinutes"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger id="appt-duration">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NO_DURATION_VALUE}>
                          {t("form.durationNone")}
                        </SelectItem>
                        {[15, 30, 45, 60].map((minutes) => (
                          <SelectItem key={minutes} value={String(minutes)}>
                            {t("form.durationMinutes", { minutes })}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              </Field>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field>
                <div className="flex items-center justify-between gap-2">
                  <FieldLabel htmlFor="appt-doctor">{t("form.doctorLabel")}</FieldLabel>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 px-2 text-xs"
                    onClick={() => setShowNewDoctorInput((prev) => !prev)}
                  >
                    <Plus className="size-3.5" aria-hidden="true" />
                    <span>{t("actions.addDoctor")}</span>
                  </Button>
                </div>

                {showNewDoctorInput ? (
                  <div className="flex items-center gap-2">
                    <Input
                      value={newDoctorName}
                      onChange={(event) => setNewDoctorName(event.target.value)}
                      placeholder={t("form.newDoctorPlaceholder")}
                      aria-label={t("form.newDoctorPlaceholder")}
                    />
                    <Button
                      type="button"
                      size="sm"
                      disabled={isAddingDoctor || newDoctorName.trim().length < 2}
                      onClick={handleQuickAddDoctor}
                    >
                      {t("actions.saveDoctor")}
                    </Button>
                  </div>
                ) : (
                  <Controller
                    control={control}
                    name="doctorId"
                    render={({ field }) => (
                      <Select value={field.value} onValueChange={field.onChange}>
                        <SelectTrigger id="appt-doctor">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value={NO_DOCTOR_VALUE}>
                            {t("form.doctorNone")}
                          </SelectItem>
                          {doctors.map((doctor) => (
                            <SelectItem key={doctor.id} value={doctor.id}>
                              {doctor.displayName}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  />
                )}
              </Field>

              <Field>
                <FieldLabel htmlFor="appt-branch">{t("form.branchLabel")}</FieldLabel>
                <Input
                  id="appt-branch"
                  placeholder={t("form.branchPlaceholder")}
                  {...register("branchName")}
                />
              </Field>
            </div>

            <Field>
              <FieldLabel htmlFor="appt-notes">{t("form.notesLabel")}</FieldLabel>
              <Textarea
                id="appt-notes"
                rows={2}
                placeholder={t("form.notesPlaceholder")}
                {...register("operationalNotes")}
              />
              <FieldDescription>{t("form.notesHint")}</FieldDescription>
            </Field>
          </FieldGroup>

          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => handleDialogOpenChange(false)}
              disabled={isSubmitting}
            >
              {tCommon("cancel")}
            </Button>
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting
                ? t("form.submitting")
                : isEditing
                  ? t("form.submitUpdate")
                  : t("form.submitCreate")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
