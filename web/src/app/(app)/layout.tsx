import Link from 'next/link';
import { requireUser } from '@/lib/auth/session';
import { SignOutButton } from '@/components/sign-out-button';

/**
 * Shell for every signed-in page. `requireUser()` here is the real auth
 * boundary — middleware only does the cheap cookie-presence redirect.
 */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();

  return (
    <div className="min-h-screen">
      <header className="border-b border-ink-800 bg-ink-900/50">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3">
          <nav className="flex items-center gap-6">
            <Link href="/dashboard" className="font-semibold tracking-tight">
              <span className="text-white">Job</span>
              <span className="text-accent-500">Fill</span>
            </Link>
            <Link
              href="/dashboard"
              className="text-sm text-slate-400 transition hover:text-white"
            >
              Dashboard
            </Link>
            <Link href="/settings" className="text-sm text-slate-400 transition hover:text-white">
              Settings
            </Link>
          </nav>

          <div className="flex items-center gap-4">
            <span className="hidden text-sm text-slate-500 sm:inline">{user.email}</span>
            <SignOutButton />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-10">{children}</main>
    </div>
  );
}
