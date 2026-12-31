import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

export interface LoadingStateProps {
  /** Render an inline spinner or multi-row skeleton placeholder. */
  variant?: "spinner" | "skeleton";
  /** Accessible status label (also shown beside the spinner). */
  label?: string;
  /** Number of placeholder rows when `variant="skeleton"`. */
  rows?: number;
  className?: string;
}

/**
 * Standardized loading indicator supporting spinner and skeleton layouts.
 */
export function LoadingState({
  variant = "spinner",
  label = "Loading...",
  rows = 3,
  className,
}: LoadingStateProps) {
  if (variant === "skeleton") {
    return (
      <div
        role="status"
        aria-live="polite"
        aria-label={label}
        className={cn("flex flex-col gap-3", className)}
      >
        {Array.from({ length: rows }, (_, index) => (
          <div
            key={index}
            className="flex items-center justify-between gap-4 rounded-lg border border-border bg-card p-4"
          >
            <div className="flex flex-1 flex-col gap-2">
              <Skeleton className="h-4 w-2/5" />
              <Skeleton className="h-3 w-3/5" />
            </div>
            <Skeleton className="h-6 w-20 rounded-full" />
          </div>
        ))}
        <span className="sr-only">{label}</span>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "flex items-center justify-center gap-2.5 rounded-lg border border-border bg-card p-8 text-sm text-muted-foreground",
        className
      )}
    >
      <Spinner className="size-4 text-primary" />
      <span>{label}</span>
    </div>
  );
}
