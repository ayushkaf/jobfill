import Link from 'next/link';
import { requireAdminPage } from '@/lib/admin/guard';
import { SignOutButton } from '@/components/sign-out-button';

/**
 * Shell for the admin console.
 *
 * The layout calls requireAdminPage(), but every leaf page calls it too. A
 * layout guard alone is not a security boundary in the App Router — a route
 * handler placed inside this group would not run it, and a page that is
 * streamed can begin before a layout resolves. Defence belongs at the leaf.
 */
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireAdminPage();

  return (
    <div className="min-h-screen">
      <header className="border-b border-amber-900/40 bg-amber-950/20">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3">
          <nav className="flex items-center gap-6">
            <Link href="/admin" className="font-semibold tracking-tight">
              <span className="text-white">Job</span>
              <span className="text-accent-500">Fill</span>
              <span className="ml-2 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-amber-300">
                admin
              </span>
            </Link>
            <Link href="/admin" className="text-sm text-slate-400 transition hover:text-white">
              Insights
            </Link>
            <Link href="/admin/users" className="text-sm text-slate-400 transition hover:text-white">
              Users
            </Link>
            <Link href="/admin/settings" className="text-sm text-slate-400 transition hover:text-white">
              Settings
            </Link>
            <Link href="/admin/sites" className="text-sm text-slate-400 transition hover:text-white">
              Sites
            </Link>
            <Link href="/admin/support" className="text-sm text-slate-400 transition hover:text-white">
              Support
            </Link>
            <Link href="/admin/audit" className="text-sm text-slate-400 transition hover:text-white">
              Audit
            </Link>
          </nav>

          <div className="flex items-center gap-4">
            <Link href="/dashboard" className="text-sm text-slate-400 hover:text-white">
              Leave admin
            </Link>
            <span className="hidden text-sm text-slate-500 sm:inline">{ctx.email}</span>
            <SignOutButton />
          </div>
        </div>
      </header>

      <div className="border-b border-ink-800 bg-ink-900/40">
        <p className="mx-auto max-w-6xl px-4 py-2 text-xs text-slate-500">
          Operator view. Counts and aggregates only — no resume contents, saved answers, or profile
          text. Every action here is recorded in the audit log.
        </p>
      </div>

      <main className="mx-auto max-w-6xl px-4 py-8">{children}</main>
    </div>
  );
}
