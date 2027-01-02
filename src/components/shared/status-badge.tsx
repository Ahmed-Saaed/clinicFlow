import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export type StatusTone = "success" | "warning" | "destructive" | "info" | "neutral";

export type ClinicDomainStatus =
  | "BOOKED"
  | "CONFIRMED"
  | "CANCELLED"
  | "NO_SHOW"
  | "SEEN"
  | "SCHEDULED"
  | "SENT"
  | "DELIVERED"
  | "READ"
  | "FAILED"
  | "SKIPPED"
  | "PENDING"
  | "REQUESTED"
  | "CHASING"
  | "APPROVED"
  | "REJECTED"
  | "ABANDONED"
  | "OPEN"
  | "COMPLETED";

const TONE_CLASSES: Record<StatusTone, string> = {
  success: "bg-status-success-bg text-status-success-fg border-status-success-border",
  warning: "bg-status-warning-bg text-status-warning-fg border-status-warning-border",
  destructive:
    "bg-status-destructive-bg text-status-destructive-fg border-status-destructive-border",
  info: "bg-status-info-bg text-status-info-fg border-status-info-border",
  neutral: "bg-status-neutral-bg text-status-neutral-fg border-status-neutral-border",
};

const DOMAIN_STATUS_TONE: Record<ClinicDomainStatus, StatusTone> = {
  CONFIRMED: "success",
  DELIVERED: "success",
  READ: "success",
  APPROVED: "success",
  COMPLETED: "success",
  SCHEDULED: "warning",
  SENT: "warning",
  PENDING: "warning",
  CHASING: "warning",
  OPEN: "warning",
  FAILED: "destructive",
  CANCELLED: "destructive",
  NO_SHOW: "destructive",
  REJECTED: "destructive",
  BOOKED: "info",
  REQUESTED: "info",
  SEEN: "neutral",
  SKIPPED: "neutral",
  ABANDONED: "neutral",
};

/**
 * Maps ClinicFlow appointment and reminder status enums to semantic badge tones.
 */
export function getDomainStatusTone(status: ClinicDomainStatus): StatusTone {
  return DOMAIN_STATUS_TONE[status];
}

export interface StatusBadgeProps {
  /** Semantic tone driving the soft background, high-contrast ink, and border. */
  tone: StatusTone;
  /** Localized human-readable status label. */
  label: string;
  className?: string;
}

/**
 * High-contrast pill badge for appointment, reminder, stock, and insurance statuses.
 */
export function StatusBadge({ tone, label, className }: StatusBadgeProps) {
  return (
    <Badge
      variant="outline"
      className={cn(
        "rounded-full border px-2.5 py-0.5 text-xs font-medium",
        TONE_CLASSES[tone],
        className
      )}
    >
      {label}
    </Badge>
  );
}
