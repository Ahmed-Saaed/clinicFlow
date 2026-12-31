"use client";

import { AlertCircle, RotateCw } from "lucide-react";
import { useTranslations } from "next-intl";
import { BidiIsolate } from "@/components/shared/bidi-isolate";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface ErrorStateProps {
  /** Localized error title. */
  title: string;
  /** Localized safe error summary (never include PII or raw stack traces). */
  description?: string;
  /** Optional retry callback that renders a retry button when supplied. */
  onRetry?: () => void;
  /** Optional override for the retry button label. */
  retryLabel?: string;
  /** Optional server `requestId` displayed inside `<BidiIsolate>` for support lookup. */
  requestId?: string;
  className?: string;
}

/**
 * Standardized error callout for failed loads and recoverable screen errors.
 */
export function ErrorState({
  title,
  description,
  onRetry,
  retryLabel,
  requestId,
  className,
}: ErrorStateProps) {
  const tCommon = useTranslations("common");

  return (
    <Alert
      variant="destructive"
      className={cn(
        "border-status-destructive-border bg-status-destructive-bg text-status-destructive-fg",
        className
      )}
    >
      <AlertCircle aria-hidden="true" />
      <AlertTitle className="font-semibold text-status-destructive-fg">
        {title}
      </AlertTitle>
      <AlertDescription className="flex flex-col gap-3 text-status-destructive-fg/90">
        {description ? <p>{description}</p> : null}
        {requestId ? (
          <p className="text-xs text-status-destructive-fg/80">
            {tCommon("referenceId")}:{" "}
            <BidiIsolate className="font-mono font-medium">{requestId}</BidiIsolate>
          </p>
        ) : null}
        {onRetry ? (
          <div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onRetry}
              className="border-status-destructive-border bg-card text-status-destructive-fg hover:bg-status-destructive-bg"
            >
              <RotateCw data-icon="inline-start" aria-hidden="true" />
              {retryLabel ?? tCommon("retry")}
            </Button>
          </div>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}
