import Link from 'next/link';
import { requireAdminPage } from '@/lib/admin/guard';
import { listGrants, currentGrant, GRANT_TTL_MINUTES } from '@/lib/admin/support';

export const dynamic = 'force-dynamic';
export const metadata = { robots: { index: false, follow: false } };

/**
 * The support register.
 *
 * Every grant ever opened, visible to every admin — not filtered to your own.
 * On an install with a handful of operators the strongest realistic deterrent
 * is not a permission check but the knowledge that a colleague can see what you
 * looked at, and when, and for how long. Hiding other admins' grants would
 * remove the only social control that actually scales here.
 */
export default async function SupportPage() {
  const ctx = await requireAdminPage();
  const [grants, mine] = await Promise.all([
    listGrants(100),
    currentGrant(ctx.actor.userId as string),
  ]);

  const unnotified = grants.filter((g) => g.unnotified && !g.live);

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-xl font-semibold text-white">Support access</h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-400">
          A support grant is a {GRANT_TTL_MINUTES}-minute, audit-logged window to read one user&rsquo;s
          saved answers and profile text. The user is emailed every time one is opened. It never
          exposes uploaded files, writing samples, or passwords, and it cannot be used to sign in as
          them or change their data.
        </p>
      </div>

      {mine ? (
        <div className="rounded-lg border border-red-800 bg-red-950/40 p-4">
          <p className="text-sm font-medium text-red-200">
            You have an open grant on {mine.subjectEmail}.
          </p>
          <Link
            href={`/admin/support/${mine.id}`}
            className="mt-2 inline-block text-sm text-red-300 underline hover:text-red-100"
          >
            Open it &rarr;
          </Link>
        </div>
      ) : null}

      {unnotified.length > 0 ? (
        <div className="rounded-lg border border-amber-800 bg-amber-950/30 p-4">
          <p className="text-sm font-medium text-amber-200">
            {unnotified.length} grant{unnotified.length === 1 ? '' : 's'} could not notify the user.
          </p>
          <p className="mt-1 text-xs text-amber-300/80">
            The access still happened and is logged. These are listed first so the notice can be
            sent by hand.
          </p>
        </div>
      ) : null}

      <div className="overflow-x-auto rounded-lg border border-ink-800">
        <table className="w-full text-left text-sm">
          <thead className="bg-ink-900/60 text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-4 py-3 font-medium">Opened</th>
              <th className="px-4 py-3 font-medium">Operator</th>
              <th className="px-4 py-3 font-medium">Subject</th>
              <th className="px-4 py-3 font-medium">Reason</th>
              <th className="px-4 py-3 font-medium">Reads</th>
              <th className="px-4 py-3 font-medium">State</th>
              <th className="px-4 py-3 font-medium">User told</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-ink-800">
            {grants.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                  No support grant has ever been opened.
                </td>
              </tr>
            ) : (
              grants.map((g) => (
                <tr key={g.id} className={g.live ? 'bg-red-950/20' : undefined}>
                  <td className="px-4 py-3 text-slate-400">
                    {g.createdAt.toISOString().replace('T', ' ').slice(0, 16)}
                  </td>
                  <td className="px-4 py-3 text-slate-300">{g.adminEmail}</td>
                  <td className="px-4 py-3 text-slate-300">{g.subjectEmail}</td>
                  <td className="px-4 py-3 text-slate-400">{g.category.replace(/-/g, ' ')}</td>
                  <td className="px-4 py-3 tabular-nums text-slate-400">{g.readCount}</td>
                  <td className="px-4 py-3">
                    {g.live ? (
                      <span className="rounded bg-red-500/20 px-1.5 py-0.5 text-xs text-red-300">
                        live
                      </span>
                    ) : g.revokedAt ? (
                      <span className="text-xs text-slate-500">closed</span>
                    ) : (
                      <span className="text-xs text-slate-500">expired</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {g.notifiedAt ? (
                      <span className="text-xs text-slate-500">yes</span>
                    ) : (
                      <span className="text-xs text-amber-400">NOT SENT</span>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <p className="text-xs text-slate-600">
        Grants are opened from a user&rsquo;s page, not from here. This list is the permanent record;
        it is never pruned by the retention sweeper.
      </p>
    </div>
  );
}
