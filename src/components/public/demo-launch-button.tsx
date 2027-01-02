"use client";

import { useState } from "react";
import { ArrowRight } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { DirectionalIcon } from "@/components/shared/directional-icon";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useRouter } from "@/i18n/navigation";

interface DemoLaunchButtonProps {
  role?: "OWNER" | "DESK";
  label: string;
  variant?: "default" | "outline" | "secondary";
  size?: "default" | "sm" | "lg";
  className?: string;
  showArrow?: boolean;
  onLaunched?: () => void;
}

/**
 * One-click interactive sandbox launcher.
 *
 * Calls `POST /api/demo/enter` to mint a real server-side Better Auth session
 * for the fictional Al-Noor Dental Clinic (`OWNER` or `DESK`) and navigates
 * directly into `/[locale]/desk`.
 */
export function DemoLaunchButton({
  role = "OWNER",
  label,
  variant = "default",
  size = "default",
  className,
  showArrow = true,
  onLaunched,
}: DemoLaunchButtonProps) {
  const tLanding = useTranslations("landing");
  const router = useRouter();
  const [isLaunching, setIsLaunching] = useState(false);

  async function handleLaunch() {
    if (isLaunching) {
      return;
    }

    setIsLaunching(true);
    try {
      const response = await fetch("/api/demo/enter", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ role }),
      });

      if (!response.ok) {
        toast.error(tLanding("sandboxError"));
        setIsLaunching(false);
        return;
      }

      const payload = (await response.json()) as { redirectTo?: string };
      onLaunched?.();
      router.push(payload.redirectTo ?? "/desk");
      router.refresh();
    } catch {
      toast.error(tLanding("sandboxError"));
      setIsLaunching(false);
    }
  }

  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      className={className}
      disabled={isLaunching}
      aria-busy={isLaunching}
      onClick={handleLaunch}
      data-testid={`demo-launch-${role.toLowerCase()}`}
    >
      {isLaunching ? (
        <>
          <Spinner className="size-4" />
          <span>{tLanding("ctaLaunching")}</span>
        </>
      ) : (
        <>
          <span>{label}</span>
          {showArrow ? (
            <DirectionalIcon
              icon={ArrowRight}
              className="size-4"
              data-icon="inline-end"
            />
          ) : null}
        </>
      )}
    </Button>
  );
}
