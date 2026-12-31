import * as React from "react";
import { cn } from "cn";

/**
 * ClinicFlow text input primitive.
 *
 * Automatically applies `dir="ltr"` and `rtl:text-end` on `type="tel"` and
 * `type="email"` (documented in `design.md`) so leading `+` signs and email
 * carets behave naturally inside Arabic RTL forms.
 */
function Input({ className, type, dir, ...props }: React.ComponentProps<"input">) {
  const isLtrTokenType = type === "tel" || type === "email";
  const resolvedDir = dir ?? (isLtrTokenType ? "ltr" : undefined);

  return (
    <input
      type={type}
      dir={resolvedDir}
      data-slot="input"
      className={cn(
        "h-9 w-full min-w-0 rounded-md border border-input bg-card px-3 py-1 text-base transition-colors outline-none file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/25 md:text-sm",
        isLtrTokenType && "tabular-nums rtl:text-end",
        className
      )}
      {...props}
    />
  );
}

export { Input };
