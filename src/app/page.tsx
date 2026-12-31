import Link from "next/link";

/**
 * Minimal scaffold home page for Feature 1 (Stack & architecture).
 *
 * Confirms the Next.js App Router and Tailwind CSS 4 setup boots cleanly.
 * Public landing and clinic workspace screens arrive in later features.
 */
export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center px-6 py-16">
      <div className="rounded-xl border border-slate-200 bg-white p-8 shadow-sm">
        <p className="text-sm font-medium text-teal-700">ClinicFlow</p>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight text-slate-900">
          Application scaffold is running
        </h1>
        <p className="mt-3 text-sm leading-6 text-slate-600">
          Core Next.js, TypeScript, Prisma, Tailwind CSS, Zod, and structured
          logging foundations are in place.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link
            href="/api/health"
            className="inline-flex items-center rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
          >
            Check /api/health
          </Link>
        </div>
      </div>
    </main>
  );
}
