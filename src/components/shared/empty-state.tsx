import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { cn } from "@/lib/utils";

export interface EmptyStateProps {
  /** Optional Lucide icon rendered inside a soft muted container. */
  icon?: LucideIcon;
  /** Primary empty-state heading. */
  title: string;
  /** Supporting guidance explaining what appears here or what to do next. */
  description?: string;
  /** Optional primary call-to-action button or link. */
  action?: ReactNode;
  className?: string;
}

/**
 * Standardized empty state for ClinicFlow tables, lists, and dashboard cards.
 */
export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  className,
}: EmptyStateProps) {
  return (
    <Empty
      className={cn(
        "rounded-lg border border-dashed border-border bg-card/60 px-6 py-10",
        className
      )}
    >
      <EmptyHeader>
        {Icon ? (
          <EmptyMedia variant="icon">
            <Icon aria-hidden="true" />
          </EmptyMedia>
        ) : null}
        <EmptyTitle className="text-base font-semibold text-foreground">
          {title}
        </EmptyTitle>
        {description ? (
          <EmptyDescription className="text-sm text-muted-foreground">
            {description}
          </EmptyDescription>
        ) : null}
      </EmptyHeader>
      {action ? <EmptyContent>{action}</EmptyContent> : null}
    </Empty>
  );
}
