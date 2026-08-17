import { requireAdminPage } from '@/lib/admin/guard';
import { getDashboardSnapshot, type Cell } from '@/lib/admin/aggregates';
import { auditTamperCount } from '@/lib/admin/audit';
import { getFlags } from '@/lib/admin/flags';
import { K_ANON } from '@/lib/admin/ingest';

export const dynamic = 'force-dynamic';

/** A suppressed cell renders as an em dash, never as zero. */
const show = (v: Cell, suffix = ''): string => (v === null ? '—' : `${v}${suffix}`);
const usd = (micros: Cell) => (micros === null ? '—' : `$${(micros / 1_000_000).toFixed(3)}`);

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-lg border border-ink-700 bg-ink-900/50 p-4">
      <p className="text-xs uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-white">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

function Panel({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="card">
      <h2 className="text-sm font-medium uppercase tracking-wide text-slate-400">{title}</h2>
      {note && <p className="mt-1 text-xs text-slate-500">{note}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

export default async function AdminInsightsPage() {
  await requireAdminPage();

  const flags = await getFlags();
  const snap = await getDashboardSnapshot({ timeZone: flags.dayKeyTz });
  const tampered = await auditTamperCount();

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-white">Insights</h1>
          <p className="mt-1 text-sm text-slate-400">
            As of {snap.generatedAt.toLocaleTimeString('en-AU')} · cells below{' '}
            {K_ANON} distinct users are suppressed
          </p>
        </div>
        {!flags.aiEnabled && (
          <span className="rounded-md border border-amber-600/50 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-300">
            AI answering is OFF globally
          </span>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Users" value={String(snap.headline.totalUsers)} hint={`${snap.headline.admins} admin · ${snap.headline.disabled} disabled`} />
        <Stat label="Active (7d)" value={String(snap.headline.activeUsers7d)} />
        <Stat label="Profiles" value={String(snap.headline.profiles)} />
        <Stat label="Applications 30d" value={show(snap.headline.applications30d)} hint={`today ${show(snap.headline.applicationsToday)} · 7d ${show(snap.headline.applications7d)}`} />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="Fill effectiveness" note="Average per application, last 30 days.">
          <div className="grid grid-cols-2 gap-4 text-sm">
            <div><span className="text-slate-500">Filled</span><p className="text-lg text-accent-400">{show(snap.fill.avgFilled)}</p></div>
            <div><span className="text-slate-500">Needs review</span><p className="text-lg text-orange-400">{show(snap.fill.avgReview)}</p></div>
          </div>
        </Panel>

        <Panel title="Answer layers" note="Layer 1 should grow and Layer 2 shrink as the loop learns.">
          <div className="grid grid-cols-3 gap-4 text-sm">
            <div><span className="text-slate-500">Saved answers</span><p className="text-lg text-accent-400">{show(snap.fill.layer1)}</p></div>
            <div><span className="text-slate-500">AI decided</span><p className="text-lg text-sky-400">{show(snap.fill.layer2)}</p></div>
            <div><span className="text-slate-500">Human</span><p className="text-lg text-orange-400">{show(snap.fill.layer3)}</p></div>
          </div>
        </Panel>

        <Panel title="DecisionCache" note="Questions answered without an API call.">
          <p className="text-2xl font-semibold text-white">{show(snap.cache.hitRatePct, '%')}</p>
          <p className="mt-1 text-xs text-slate-500">{snap.cache.hits} hit · {snap.cache.misses} miss</p>
        </Panel>

        <Panel title="Prompt cache" note="Share of prompt tokens billed at cache-read rates.">
          <p className="text-2xl font-semibold text-white">{show(snap.promptCache.servedPct, '%')}</p>
          <p className="mt-1 text-xs text-slate-500">
            {snap.promptCache.readTokens.toLocaleString()} read ·{' '}
            {snap.promptCache.creationTokens.toLocaleString()} write ·{' '}
            {snap.promptCache.uncachedTokens.toLocaleString()} uncached
          </p>
        </Panel>
      </div>

      <Panel title="Layer 1 share over time" note="Percentage of answers coming from saved rules, by day.">
        {snap.layerSeries.every((p) => p.value === null) ? (
          <p className="text-sm text-slate-500">Not enough distinct users on any day yet.</p>
        ) : (
          <div className="flex items-end gap-1" style={{ height: 96 }}>
            {snap.layerSeries.map((p) => (
              <div key={p.dayKey} className="flex-1" title={`${p.dayKey}: ${show(p.value, '%')}`}>
                <div
                  className={p.value === null ? 'bg-ink-700' : 'bg-accent-600'}
                  style={{ height: `${p.value === null ? 4 : Math.max(4, p.value)}%`, minHeight: 4 }}
                />
              </div>
            ))}
          </div>
        )}
      </Panel>

      <Panel
        title="Top unanswered questions"
        note={`Cross-user, content-free, redacted at ingestion. Only questions seen by ${K_ANON}+ distinct users appear.`}
      >
        {snap.topQuestions.length === 0 ? (
          <p className="text-sm text-slate-500">
            Nothing has crossed the anonymity floor yet. This is expected on a small install.
          </p>
        ) : (
          <ul className="divide-y divide-ink-800">
            {snap.topQuestions.map((q) => (
              <li key={q.text} className="flex items-start justify-between gap-4 py-2">
                <span className="text-sm text-slate-300">{q.text}</span>
                <span className="shrink-0 text-xs text-slate-500">
                  {q.layer3} to human · {q.distinctUsers} users
                </span>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="Sites">
          {snap.sites.length === 0 ? (
            <p className="text-sm text-slate-500">No applications logged yet.</p>
          ) : (
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs uppercase text-slate-500"><th>Domain</th><th>Apps</th><th>Fill rate</th></tr></thead>
              <tbody className="divide-y divide-ink-800">
                {snap.sites.map((s) => (
                  <tr key={s.siteDomain}>
                    <td className="py-1.5 text-slate-300">{s.siteDomain}</td>
                    <td className="text-slate-400">{show(s.applications)}</td>
                    <td className="text-slate-400">{show(s.fillRatePct, '%')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>

        <Panel title="Recent errors" note="Coalesced: one row per day, kind, code and site.">
          {snap.errors.length === 0 ? (
            <p className="text-sm text-slate-500">No errors in the last 7 days.</p>
          ) : (
            <ul className="divide-y divide-ink-800 text-sm">
              {snap.errors.map((e, i) => (
                <li key={i} className="flex items-center justify-between gap-3 py-1.5">
                  <span className="text-slate-300">{e.kind} · {e.code}</span>
                  <span className="text-xs text-slate-500">{e.siteDomain} · ×{e.count}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <Panel title="AI spend" note="Per day, from the pre-aggregated table.">
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs uppercase text-slate-500"><th>Day</th><th>Calls</th><th>Cost</th></tr></thead>
          <tbody className="divide-y divide-ink-800">
            {snap.ai.filter((d) => d.calls !== null || d.users > 0).slice(-7).map((d) => (
              <tr key={d.dayKey}>
                <td className="py-1.5 text-slate-300">{d.dayKey}</td>
                <td className="text-slate-400">{show(d.calls)}</td>
                <td className="text-slate-400">{usd(d.costMicros)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>

      <Panel title="Health">
        <div className="grid gap-4 text-sm sm:grid-cols-3">
          <div><span className="text-slate-500">Audit rows</span><p className="text-lg text-slate-200">{snap.health.auditRows}</p></div>
          <div>
            <span className="text-slate-500">Seal failures</span>
            <p className={`text-lg ${tampered > 0 ? 'text-red-400' : 'text-slate-200'}`}>{tampered}</p>
          </div>
          <div>
            <span className="text-slate-500">Un-backfilled logs</span>
            <p className={`text-lg ${snap.health.unbackfilledLogs > 0 ? 'text-orange-400' : 'text-slate-200'}`}>
              {snap.health.unbackfilledLogs}
            </p>
          </div>
        </div>
      </Panel>
    </div>
  );
}
