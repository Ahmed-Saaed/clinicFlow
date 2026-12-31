"use client";

import { ArrowLeft, FileQuestion } from "lucide-react";
import { useTranslations } from "next-intl";
import { DirectionalIcon } from "@/components/shared/directional-icon";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Link } from "@/i18n/navigation";

/**
 * Localized 404 screen rendered inside `src/app/[locale]/layout.tsx`.
 * Inherits active Arabic RTL or English LTR direction, typography, and tokens.
 */
export default function LocaleNotFoundPage() {
  const tCommon = useTranslations("common");

  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-6">
      <Card className="w-full max-w-md text-center">
        <CardHeader className="items-center gap-3">
          <div className="flex size-12 items-center justify-center rounded-full bg-status-info-bg text-status-info-fg">
            <FileQuestion className="size-6" aria-hidden="true" />
          </div>
          <CardTitle className="text-xl font-semibold">
            {tCommon("notFoundTitle")}
          </CardTitle>
          <CardDescription className="leading-relaxed">
            {tCommon("notFoundDescription")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <p className="text-xs font-medium text-muted-foreground tabular-nums">
            HTTP 404
          </p>
        </CardContent>
        <CardFooter className="justify-center">
          <Button asChild>
            <Link href="/">
              <DirectionalIcon icon={ArrowLeft} data-icon="inline-start" />
              {tCommon("backToHome")}
            </Link>
          </Button>
        </CardFooter>
      </Card>
    </main>
  );
}
