import { requireUser } from '@/lib/auth/session';

export default async function DashboardPage() {
  const user = await requireUser();

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold text-white">Dashboard</h1>
        <p className="mt-1 text-sm text-slate-400">
          Signed in as {user.email} · verified{' '}
          {user.emailVerifiedAt?.toLocaleDateString('en-AU', {
            day: 'numeric',
            month: 'short',
            year: 'numeric',
          })}
        </p>
      </div>

      <div className="card">
        <h2 className="text-sm font-medium uppercase tracking-wide text-slate-400">
          Career profiles
        </h2>
        <p className="mt-3 text-sm text-slate-400">
          Profiles, resumes and the answer library arrive in Phase 2. Auth is done — you can
          register, verify by emailed code, sign in, change your password and sign out.
        </p>
      </div>
    </div>
  );
}
