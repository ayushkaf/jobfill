import Link from 'next/link';
import { requireAdminPage } from '@/lib/admin/guard';
import { adminListUsers } from '@/lib/admin/lens';

export const dynamic = 'force-dynamic';

type Props = { searchParams: Promise<{ q?: string }> };

export default async function AdminUsersPage({ searchParams }: Props) {
  const ctx = await requireAdminPage();
  const { q } = await searchParams;

  const users = await adminListUsers({ actor: ctx.actor, query: q, limit: 100 });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white">Users</h1>
        <p className="mt-1 text-sm text-slate-400">
          Counts only. Profile names, answers and document filenames are not shown here.
        </p>
      </div>

      <form method="get" className="flex gap-2">
        <input
          name="q"
          defaultValue={q ?? ''}
          placeholder="Search by email"
          className="field max-w-sm"
        />
        <button type="submit" className="btn-ghost">Search</button>
      </form>

      <div className="overflow-x-auto rounded-lg border border-ink-700">
        <table className="w-full text-sm">
          <thead className="bg-ink-900/60 text-left text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-4 py-2">Email</th>
              <th className="px-4 py-2">Role</th>
              <th className="px-4 py-2">State</th>
              <th className="px-4 py-2">Profiles</th>
              <th className="px-4 py-2">Answers</th>
              <th className="px-4 py-2">Apps</th>
              <th className="px-4 py-2">AI key</th>
              <th className="px-4 py-2">Last seen</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-ink-800">
            {users.map((u) => (
              <tr key={u.id} className={u.disabledAt ? 'opacity-60' : undefined}>
                <td className="px-4 py-2">
                  <Link href={`/admin/users/${u.id}`} className="text-slate-200 hover:text-accent-400">
                    {u.email}
                  </Link>
                </td>
                <td className="px-4 py-2">
                  {u.role === 'admin' ? (
                    <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] uppercase text-amber-300">admin</span>
                  ) : (
                    <span className="text-slate-500">user</span>
                  )}
                </td>
                <td className="px-4 py-2">
                  {u.disabledAt ? (
                    <span className="text-red-400">disabled</span>
                  ) : u.emailVerifiedAt ? (
                    <span className="text-accent-400">active</span>
                  ) : (
                    <span className="text-slate-500">unverified</span>
                  )}
                </td>
                <td className="px-4 py-2 text-slate-400">{u.counts.profiles}</td>
                <td className="px-4 py-2 text-slate-400">{u.counts.answerRules}</td>
                <td className="px-4 py-2 text-slate-400">{u.counts.applications}</td>
                <td className="px-4 py-2 text-slate-400">{u.hasAnthropicKey ? 'yes' : '—'}</td>
                <td className="px-4 py-2 text-slate-500">
                  {u.lastSeenAt ? u.lastSeenAt.toLocaleDateString('en-AU') : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {users.length === 0 && <p className="text-sm text-slate-500">No users match.</p>}
    </div>
  );
}
