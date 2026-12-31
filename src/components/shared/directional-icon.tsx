import type { LucideIcon, LucideProps } from "lucide-react";
import { cn } from "@/lib/utils";

export interface DirectionalIconProps extends LucideProps {
  /** Lucide icon component passed as an object reference (e.g. `ArrowRight`). */
  icon: LucideIcon;
  /**
   * Mirrors the icon horizontally in RTL layouts (`rtl:scale-x-[-1]`).
   * Defaults to `true` for arrows, chevrons, and directional progression icons.
   * Pass `false` for non-directional icons (checkmarks, clocks, phones, logos).
   */
  mirrorInRtl?: boolean;
  /** Forwarded shadcn button icon slot attribute (`"inline-start"` or `"inline-end"`). */
  "data-icon"?: "inline-start" | "inline-end";
}

/**
 * Renders a Lucide icon with opt-out RTL horizontal mirroring and `data-icon` forwarding.
 */
export function DirectionalIcon({
  icon: Icon,
  mirrorInRtl = true,
  className,
  "aria-hidden": ariaHidden = true,
  ...props
}: DirectionalIconProps) {
  return (
    <Icon
      aria-hidden={ariaHidden}
      className={cn(mirrorInRtl && "rtl:scale-x-[-1]", className)}
      {...props}
    />
  );
}
