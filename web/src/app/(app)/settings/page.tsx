import { requireUser } from '@/lib/auth/session';
import { ChangePasswordForm } from './change-password-form';

export default async function SettingsPage() {
  const user = await requireUser();

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold text-white">Settings</h1>
        <p className="mt-1 text-sm text-slate-400">Account and security.</p>
      </div>

      <section className="card">
        <h2 className="text-sm font-medium uppercase tracking-wide text-slate-400">Account</h2>
        <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-slate-500">Email</dt>
            <dd className="text-slate-200">{user.email}</dd>
          </div>
          <div>
            <dt className="text-slate-500">Member since</dt>
            <dd className="text-slate-200">
              {user.createdAt.toLocaleDateString('en-AU', {
                day: 'numeric',
                month: 'short',
                year: 'numeric',
              })}
            </dd>
          </div>
        </dl>
      </section>

      <section className="card">
        <h2 className="text-sm font-medium uppercase tracking-wide text-slate-400">
          Change password
        </h2>
        <ChangePasswordForm />
      </section>

      <section className="card">
        <h2 className="text-sm font-medium uppercase tracking-wide text-slate-400">
          Extension tokens
        </h2>
        <p className="mt-3 text-sm text-slate-400">
          Extension pairing tokens and the Anthropic API key land in Phase 3 and Phase 5.
        </p>
      </section>
    </div>
  );
}
