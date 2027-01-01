"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Save } from "lucide-react";
import { useTranslations } from "next-intl";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
import { useRouter } from "@/i18n/navigation";

interface ClinicSettingsFormProps {
  initialSettings: {
    name: string;
    defaultLocale: "AR" | "EN";
    reminderSendHour: number;
    allowNegativeStock: boolean;
    defaultLowStockThreshold: number;
  };
  canEdit: boolean;
}

interface ClinicSettingsValues {
  name: string;
  defaultLocale: "AR" | "EN";
  reminderSendHour: number;
  defaultLowStockThreshold: number;
  allowNegativeStock: boolean;
}

/**
 * Clinic operational settings form (`PATCH /api/workspace/settings`).
 */
export function ClinicSettingsForm({
  initialSettings,
  canEdit,
}: ClinicSettingsFormProps) {
  const tSettings = useTranslations("settings");
  const tValidation = useTranslations("validation");
  const router = useRouter();

  const schema = z.object({
    name: z
      .string()
      .trim()
      .min(2, tValidation("minLength", { min: 2 }))
      .max(120),
    defaultLocale: z.enum(["AR", "EN"]),
    reminderSendHour: z.number().int().min(0).max(23),
    defaultLowStockThreshold: z.number().int().min(0).max(100000),
    allowNegativeStock: z.boolean(),
  });

  const {
    register,
    control,
    handleSubmit,
    formState: { errors, isSubmitting, isDirty },
    reset,
  } = useForm<ClinicSettingsValues>({
    resolver: zodResolver(schema),
    defaultValues: initialSettings,
  });

  async function onSubmit(values: ClinicSettingsValues) {
    if (!canEdit) {
      return;
    }

    try {
      const response = await fetch("/api/workspace/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(values),
      });

      const payload = (await response.json()) as {
        clinic?: ClinicSettingsValues;
        error?: { message?: string };
      };

      if (!response.ok) {
        toast.error(payload.error?.message ?? tSettings("settingsSaveError"));
        return;
      }

      reset(values);
      toast.success(tSettings("settingsSavedToast"));
      router.refresh();
    } catch {
      toast.error(tSettings("settingsSaveError"));
    }
  }

  return (
    <Card>
      <CardHeader className="gap-1">
        <CardTitle className="text-lg font-semibold leading-[1.4]">
          {tSettings("generalTitle")}
        </CardTitle>
        <CardDescription className="text-sm leading-[1.6]">
          {tSettings("generalDescription")}
        </CardDescription>
      </CardHeader>

      <form onSubmit={handleSubmit(onSubmit)} noValidate>
        <CardContent>
          <FieldGroup className="grid gap-5 sm:grid-cols-2">
            <Field
              data-invalid={Boolean(errors.name) || undefined}
              className="sm:col-span-2"
            >
              <FieldLabel htmlFor="clinic-name">
                {tSettings("clinicNameLabel")}
              </FieldLabel>
              <Input
                id="clinic-name"
                type="text"
                disabled={!canEdit || isSubmitting}
                aria-invalid={Boolean(errors.name)}
                {...register("name")}
              />
              <FieldError errors={errors.name ? [errors.name] : undefined} />
            </Field>

            <Field data-invalid={Boolean(errors.defaultLocale) || undefined}>
              <FieldLabel htmlFor="clinic-default-locale">
                {tSettings("defaultLocaleLabel")}
              </FieldLabel>
              <Controller
                name="defaultLocale"
                control={control}
                render={({ field }) => (
                  <Select
                    value={field.value}
                    onValueChange={field.onChange}
                    disabled={!canEdit || isSubmitting}
                  >
                    <SelectTrigger id="clinic-default-locale">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="AR">{tSettings("localeArabic")}</SelectItem>
                      <SelectItem value="EN">{tSettings("localeEnglish")}</SelectItem>
                    </SelectContent>
                  </Select>
                )}
              />
              <FieldError
                errors={errors.defaultLocale ? [errors.defaultLocale] : undefined}
              />
            </Field>

            <Field data-invalid={Boolean(errors.reminderSendHour) || undefined}>
              <FieldLabel htmlFor="clinic-reminder-hour">
                {tSettings("reminderSendHourLabel")}
              </FieldLabel>
              <Input
                id="clinic-reminder-hour"
                type="number"
                min={0}
                max={23}
                disabled={!canEdit || isSubmitting}
                aria-invalid={Boolean(errors.reminderSendHour)}
                className="tabular-nums"
                {...register("reminderSendHour", { valueAsNumber: true })}
              />
              <FieldError
                errors={errors.reminderSendHour ? [errors.reminderSendHour] : undefined}
              />
            </Field>

            <Field data-invalid={Boolean(errors.defaultLowStockThreshold) || undefined}>
              <FieldLabel htmlFor="clinic-low-stock">
                {tSettings("lowStockThresholdLabel")}
              </FieldLabel>
              <Input
                id="clinic-low-stock"
                type="number"
                min={0}
                max={100000}
                disabled={!canEdit || isSubmitting}
                aria-invalid={Boolean(errors.defaultLowStockThreshold)}
                className="tabular-nums"
                {...register("defaultLowStockThreshold", {
                  valueAsNumber: true,
                })}
              />
              <FieldError
                errors={
                  errors.defaultLowStockThreshold
                    ? [errors.defaultLowStockThreshold]
                    : undefined
                }
              />
            </Field>

            <Field className="flex flex-col justify-center">
              <label className="flex cursor-pointer items-start gap-3 rounded-md border border-border bg-secondary/40 p-3">
                <input
                  type="checkbox"
                  disabled={!canEdit || isSubmitting}
                  className="mt-1 size-4 accent-primary"
                  {...register("allowNegativeStock")}
                />
                <span className="flex flex-col gap-0.5">
                  <span className="text-sm font-medium text-foreground">
                    {tSettings("allowNegativeStockLabel")}
                  </span>
                  <FieldDescription>
                    {tSettings("allowNegativeStockDescription")}
                  </FieldDescription>
                </span>
              </label>
            </Field>
          </FieldGroup>
        </CardContent>

        {canEdit ? (
          <CardFooter className="mt-6 border-t border-border pt-4">
            <Button type="submit" disabled={isSubmitting || !isDirty}>
              {isSubmitting ? (
                <>
                  <Spinner className="size-4" aria-hidden="true" />
                  {tSettings("savingSettingsButton")}
                </>
              ) : (
                <>
                  <Save data-icon="inline-start" aria-hidden="true" />
                  {tSettings("saveSettingsButton")}
                </>
              )}
            </Button>
          </CardFooter>
        ) : null}
      </form>
    </Card>
  );
}
