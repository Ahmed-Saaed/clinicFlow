import createMiddleware from "next-intl/middleware";
import { routing } from "@/i18n/routing";

/**
 * Next.js 16 request proxy for locale routing.
 *
 * Redirects `/` to the `NEXT_LOCALE` cookie or `/ar`, keeps `/ar/...` and `/en/...`
 * intact, and strictly bypasses `/api/*`, `/_next/*`, `/_vercel/*`, and static files
 * so `/api/health` and future WhatsApp webhooks receive raw unmodified requests.
 */
export const proxy = createMiddleware(routing);

export default proxy;

export const config = {
  matcher: ["/((?!api|trpc|_next|_vercel|.*\\..*).*)"],
};
