import Link from "next/link";

/**
 * Minimal root fallback 404 page for requests that somehow miss the `[locale]`
 * segment. Normal unknown paths are redirected by `src/proxy.ts` into
 * `/ar/...` or `/en/...` and rendered by `src/app/[locale]/not-found.tsx`.
 */
export default function RootNotFound() {
  return (
    <html lang="ar" dir="rtl">
      <body className="flex min-h-screen items-center justify-center bg-slate-50 p-6 text-slate-900">
        <main className="flex max-w-md flex-col items-center gap-4 rounded-lg border border-slate-200 bg-white p-8 text-center shadow-xs">
          <h1 className="text-xl font-semibold">الصفحة غير موجودة</h1>
          <p className="text-sm text-slate-600">
            لم نتمكن من العثور على الصفحة المطلوبة.
          </p>
          <Link
            href="/ar"
            className="inline-flex h-9 items-center justify-center rounded-md bg-teal-700 px-4 text-sm font-medium text-white hover:bg-teal-800"
          >
            العودة إلى الرئيسية
          </Link>
        </main>
      </body>
    </html>
  );
}
