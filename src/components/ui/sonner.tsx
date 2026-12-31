"use client";

import type { CSSProperties } from "react";
import {
  CircleCheckIcon,
  InfoIcon,
  Loader2Icon,
  OctagonXIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { Toaster as Sonner, type ToasterProps } from "sonner";

/**
 * ClinicFlow toast container built on Sonner.
 *
 * Hardcodes `theme="light"` (Release 1 is light mode only, with no `next-themes`
 * dependency) and forwards `dir` and `position` from `src/app/[locale]/layout.tsx`
 * so toasts align cleanly in both Arabic RTL and English LTR.
 */
function Toaster({ ...props }: ToasterProps) {
  return (
    <Sonner
      theme="light"
      className="toaster group"
      icons={{
        success: <CircleCheckIcon className="size-4 text-status-success-fg" />,
        info: <InfoIcon className="size-4 text-status-info-fg" />,
        warning: <TriangleAlertIcon className="size-4 text-status-warning-fg" />,
        error: <OctagonXIcon className="size-4 text-status-destructive-fg" />,
        loading: <Loader2Icon className="size-4 animate-spin text-primary" />,
      }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius)",
        } as CSSProperties
      }
      toastOptions={{
        classNames: {
          toast: "cn-toast font-sans",
        },
      }}
      {...props}
    />
  );
}

export { Toaster };
