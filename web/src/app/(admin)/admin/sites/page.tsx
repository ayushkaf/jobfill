import { requireAdminPage } from '@/lib/admin/guard';
import { listSites, listFeedback, auditQueueView } from '@/lib/admin/sites';
import { SiteActions } from './site-actions';

export const dynamic = 'force-dynamic';
export const metadata = { robots: { index: false, follow: false } };

/**
 * The adapter queue.
 *
 * Shows HOSTS and STRUCTURE. It never shows who enabled a site or who reported
 * a page: `EnabledSite.host` is SUPPORT-tier and `AdapterFeedback.reporterUserId`
 * is NEVER-tier, both because they link a named person to one employer's
 * application form. If an operator needs that, it is a support grant, audited,
 * time-boxed and notified — the same rule as every other user content in this
 * console.
 */
export default async function AdminSitesPage() {
  const ctx = await requireAdminPage();
  const actor = { ...ctx.actor, userId: ctx.actor.userId as string };

  // Reading the queue is itself audited. Every column here is DEFAULT tier, so
  // this is not a privacy requirement — it is the same deterrent the support
  // register relies on: the other admin can see what you looked at.
  await auditQueueView(actor);

  const [sites, feedback] = await Promise.all([listSites(), listFeedback()]);

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-xl font-semibold text-white">Sites</h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-400">
          Hosts users have enabled JobFill on. Promoting a config to{' '}
          <span className="font-mono text-slate-300">global</span> shares its selector overrides
          with every user; banning a host stops the extension there for everyone, on their next
          request. No user identities appear on this page.
        </p>
      </div>

      <section className="card">
        <h2 className="text-sm font-medium uppercase tracking-wide text-slate-400">Domains</h2>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="py-2 font-medium">Host</th>
                <th className="py-2 font-medium">Status</th>
                <th className="py-2 font-medium">Confirmed by</th>
                <th className="py-2 font-medium">Open reports</th>
                <th className="py-2 font-medium">Updated</th>
                <th className="py-2 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-800">
              {sites.map((s) => (
                <tr key={s.host}>
                  <td className="py-2 pr-4 font-mono text-xs text-slate-300">{s.host}</td>
                  <td className="py-2 pr-4">
                    <span
                      className={
                        s.status === 'global'
                          ? 'rounded bg-accent-500/20 px-1.5 py-0.5 text-xs text-accent-300'
                          : s.status === 'disabled'
                            ? 'rounded bg-red-500/20 px-1.5 py-0.5 text-xs text-red-300'
                            : 'text-xs text-slate-500'
                      }
                    >
                      {s.status}
                    </span>
                  </td>
                  {/* A count of users, never which users. */}
                  <td className="py-2 pr-4 tabular-nums text-slate-400">{s.verifiedUserCount}</td>
                  <td className="py-2 pr-4 tabular-nums text-slate-400">{s.openFeedback}</td>
                  <td className="py-2 pr-4 text-xs text-slate-500">
                    {s.updatedAt.toISOString().slice(0, 10)}
                  </td>
                  <td className="py-2">
                    <SiteActions host={s.host} status={s.status} />
                  </td>
                </tr>
              ))}
              {sites.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500">
                    No sites enabled yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card">
        <h2 className="text-sm font-medium uppercase tracking-wide text-slate-400">
          Reported pages
        </h2>
        <p className="mt-1 text-xs text-slate-500">
          Structure only — tags, roles and labels. Field values are stripped in the browser and
          stripped again on receipt; a report that arrived carrying one is marked quarantined and
          had every string dropped.
        </p>
        <ul className="mt-4 space-y-4">
          {feedback.map((f) => (
            <li key={f.id} className="rounded border border-ink-800 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-xs text-slate-300">{f.host}</span>
                <span className="text-xs text-slate-500">
                  {f.kind.replace(/_/g, ' ')} · seen {f.occurrences}×
                  {f.quarantined && <span className="ml-2 text-amber-400">quarantined</span>}
                  {f.sanitiserFlags && (
                    <span className="ml-2 text-slate-600">[{f.sanitiserFlags}]</span>
                  )}
                </span>
              </div>
              {/*
                Rendered as ESCAPED TEXT in a <pre>, never as markup. This is a
                structure tree that originated on a third party's page; the one
                thing it must never do is execute in the admin console.
              */}
              <pre className="mt-2 max-h-48 overflow-auto rounded bg-ink-900 p-2 text-[11px] leading-relaxed text-slate-400">
                {JSON.stringify(JSON.parse(f.skeleton), null, 1)}
              </pre>
              <div className="mt-2">
                <SiteActions host={f.host} status="feedback" feedbackId={f.id} />
              </div>
            </li>
          ))}
          {feedback.length === 0 && <li className="text-sm text-slate-500">Queue is empty.</li>}
        </ul>
      </section>
    </div>
  );
}
