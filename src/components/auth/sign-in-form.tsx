"use client";

import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { AlertCircle, ArrowRight, Lock } from "lucide-react";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { DirectionalIcon } from "@/components/shared/directional-icon";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { useRouter } from "@/i18n/navigation";
import { authClient } from "@/server/auth/client";

interface SignInFormProps {
  /** Validated safe relative redirect path (defaults to `"/desk"`). */
  nextPath: string;
}

interface SignInFormValues {
  email: string;
  password: string;
}

/**
 * Bilingual email/password sign-in form backed by Better Auth.
 *
 * Returns a single generic error message for unknown email, wrong password,
 * disabled account, or missing membership so accounts cannot be enumerated.
 */
export function SignInForm({ nextPath }: SignInFormProps) {
  const tAuth = useTranslations("auth");
  const tValidation = useTranslations("validation");
  const router = useRouter();
  const [formError, setFormError] = useState<string | null>(null);

  const schema = z.object({
    email: z.string().trim().email(tValidation("invalidEmail")),
    password: z.string().min(1, tValidation("required")),
  });

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<SignInFormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      email: "",
      password: "",
    },
  });

  async function onSubmit(values: SignInFormValues) {
    setFormError(null);

    try {
      const response = await authClient.signIn.email({
        email: values.email.trim().toLowerCase(),
        password: values.password,
      });

      if (response.error) {
        const status = response.error.status;
        if (status === 429) {
          setFormError(tAuth("rateLimited"));
          return;
        }
        if (status === 401 || status === 403) {
          setFormError(tAuth("invalidCredentials"));
          return;
        }
        setFormError(tAuth("genericError"));
        return;
      }

      router.replace(nextPath);
      router.refresh();
    } catch {
      setFormError(tAuth("genericError"));
    }
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate className="flex flex-col gap-5">
      {formError ? (
        <Alert variant="destructive" role="alert">
          <AlertCircle className="size-4" aria-hidden="true" />
          <AlertDescription>{formError}</AlertDescription>
        </Alert>
      ) : null}

      <FieldGroup>
        <Field data-invalid={Boolean(errors.email) || undefined}>
          <FieldLabel htmlFor="sign-in-email">{tAuth("emailLabel")}</FieldLabel>
          <Input
            id="sign-in-email"
            type="email"
            autoComplete="email"
            placeholder={tAuth("emailPlaceholder")}
            aria-invalid={Boolean(errors.email)}
            disabled={isSubmitting}
            {...register("email")}
          />
          <FieldError errors={errors.email ? [errors.email] : undefined} />
        </Field>

        <Field data-invalid={Boolean(errors.password) || undefined}>
          <FieldLabel htmlFor="sign-in-password">{tAuth("passwordLabel")}</FieldLabel>
          <Input
            id="sign-in-password"
            type="password"
            autoComplete="current-password"
            placeholder={tAuth("passwordPlaceholder")}
            aria-invalid={Boolean(errors.password)}
            disabled={isSubmitting}
            {...register("password")}
          />
          <FieldError errors={errors.password ? [errors.password] : undefined} />
        </Field>
      </FieldGroup>

      <Button type="submit" size="lg" disabled={isSubmitting} className="w-full">
        {isSubmitting ? (
          <>
            <Spinner className="size-4" aria-hidden="true" />
            {tAuth("submittingButton")}
          </>
        ) : (
          <>
            <Lock data-icon="inline-start" aria-hidden="true" />
            {tAuth("submitButton")}
            <DirectionalIcon icon={ArrowRight} data-icon="inline-end" />
          </>
        )}
      </Button>
    </form>
  );
}
