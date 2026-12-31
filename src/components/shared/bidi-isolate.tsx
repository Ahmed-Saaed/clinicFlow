import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export interface BidiIsolateProps extends HTMLAttributes<HTMLElement> {
  /** Text direction for the isolated token. Defaults to `"ltr"` for phones, codes, and IDs. */
  dir?: "ltr" | "rtl" | "auto";
}

/**
 * Isolates pure LTR tokens (Egyptian phone numbers like `+20 100 123 4567`,
 * request IDs, service codes, and emails) inside Arabic RTL prose using `<bdi>`
 * and tabular numerals so digits and leading `+` signs never flip.
 */
export function BidiIsolate({
  dir = "ltr",
  className,
  children,
  ...props
}: BidiIsolateProps) {
  return (
    <bdi dir={dir} className={cn("tabular-nums", className)} {...props}>
      {children}
    </bdi>
  );
}
