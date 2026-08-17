import { notFound } from 'next/navigation';
import { requireAdminPage } from '@/lib/admin/guard';
import {
  SupportDenied,
  openSupportLens,
  readAnswerRules,
  readApplicationJobs,
  readDecisions,
  readDocumentNaming,
  readProfileFreetext,
  type SupportFieldGroup,
  type SupportLens,
} from '@/lib/admin/support';
import { EndGrantButton } from './end-grant-button';

// no-store, and never rendered from cache: the whole point is that each view is
// a distinct, individually-logged read. A cached render would be an unaudited one.
export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';
export const metadata = { robots: { index: false, follow: false } };

const DENIED_COPY: Record<string, string> = {
  'unknown-grant': 'That grant does not exist.',
  'wrong-admin': 'That grant belongs to another operator.',
  revoked: 'That grant has been closed.',
  expired: 'That grant has expired. Open a new one if you still need it.',
};

export default async function SupportViewPage({
  params,
}: {
  params: Promise<{ grantId: string }>;
}) {
  const ctx = await requireAdminPage();
  const { grantId } = await params;

  // Opening the lens IS the audited read. Everything below is a projection of
  // what the capability already permits, so there is no second authorisation
  // decision anywhere on this page.
  let lens: SupportLens<SupportFieldGroup>;
  try {
    // null = "exactly what this grant covers". The operator chose the groups
    // when they opened it; the page must not silently widen that.
    lens = await openSupportLens(grantId, null, {
      ...ctx.actor,
      userId: ctx.actor.userId as string,
    });
  } catch (err) {
    if (err instanceof SupportDenied) {
      return (
        <div className="rounded-lg border border-ink-800 bg-ink-900/40 p-6">
          <h1 className="text-lg font-semibold text-white">Access denied</h1>
          <p className="mt-2 text-sm text-slate-400">
            {DENIED_COPY[err.reason] ?? 'This grant cannot be used.'}
          </p>
        </div>
      );
    }
    throw err;
  }
  if (!lens) notFound();

  // Only the granted groups are even queried. A section the operator did not
  // ask for is not fetched-then-hidden; the rows never leave the database.
  const has = (g: SupportFieldGroup) => lens.groups.includes(g);

  const [profiles, rules, decisions, documents, applications] = await Promise.all([
    has('profile.freetext') ? readProfileFreetext(lens as SupportLens<'profile.freetext'>) : [],
    has('answerRule.content') ? readAnswerRules(lens as SupportLens<'answerRule.content'>) : [],
    has('decision.content') ? readDecisions(lens as SupportLens<'decision.content'>) : [],
    has('document.naming') ? readDocumentNaming(lens as SupportLens<'document.naming'>) : [],
    has('application.job') ? readApplicationJobs(lens as SupportLens<'application.job'>) : [],
  ]);

  const minutesLeft = Math.max(
    0,
    Math.round((lens.expiresAt.getTime() - Date.now()) / 60_000),
  );

  return (
    <div className="space-y-8">
      {/* The chrome turns red for the whole session. An operator should never be
          able to forget that they are inside someone's account. */}
      <div className="sticky top-0 z-10 -mx-4 flex items-center justify-between border-b border-red-700 bg-red-900 px-4 py-3">
        <div>
          <p className="text-sm font-semibold uppercase tracking-wide text-red-100">
            Support view — {lens.subjectEmail}
          </p>
          <p className="text-xs text-red-200/80">
            {minutesLeft} minute{minutesLeft === 1 ? '' : 's'} remaining. This read is logged and
            the user has been emailed.
          </p>
        </div>
        <EndGrantButton grantId={lens.grantId} />
      </div>

      <Section title="Profile text" count={profiles.length} granted={has('profile.freetext')}>
        {profiles.map((p) => (
          <div key={p.id} className="space-y-1 border-b border-ink-800 py-3 last:border-0">
            <p className="text-sm font-medium text-white">{p.name}</p>
            <Field label="Work rights" value={p.workRights} />
            <Field label="Expected salary" value={p.expectedSalary} />
            <Field label="Notice period" value={p.noticePeriod} />
            <Field label="Skills" value={p.skills} />
            <Field label="Notes to the AI" value={p.aiNotes} />
          </div>
        ))}
      </Section>

      <Section title="Saved answers" count={rules.length} granted={has('answerRule.content')}>
        <table className="w-full text-left text-sm">
          <thead className="text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="py-2 font-medium">Keywords</th>
              <th className="py-2 font-medium">Answer</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-ink-800">
            {rules.map((r) => (
              <tr key={r.id}>
                <td className="py-2 pr-4 align-top font-mono text-xs text-slate-400">{r.keywords}</td>
                <td className="py-2 text-slate-300">{r.answer}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <Section title="AI decisions (cached)" count={decisions.length} granted={has('decision.content')}>
        <table className="w-full text-left text-sm">
          <thead className="text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="py-2 font-medium">Question</th>
              <th className="py-2 font-medium">Answer</th>
              <th className="py-2 font-medium">Confidence</th>
              <th className="py-2 font-medium">Kind</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-ink-800">
            {decisions.map((d) => (
              <tr key={d.id}>
                {/* The question itself is stored only as a hash — support can
                    correlate a complaint to a decision without the page ever
                    holding the text of what the site asked. */}
                <td className="py-2 pr-4 font-mono text-xs text-slate-600">
                  {d.questionHash.slice(0, 12)}
                </td>
                <td className="py-2 pr-4 text-slate-300">{d.answer ?? <em className="text-slate-600">null</em>}</td>
                <td className="py-2 pr-4 text-slate-400">{d.confidence}</td>
                <td className="py-2 text-slate-400">{d.sensitivity}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <Section title="Documents" count={documents.length} granted={has('document.naming')}>
        <p className="mb-2 text-xs text-slate-500">
          Names and sizes only. There is no download route, in or out of support view.
        </p>
        <ul className="space-y-1 text-sm">
          {documents.map((d) => (
            <li key={d.id} className="flex justify-between text-slate-300">
              <span>
                <span className="text-slate-500">{d.kind}</span> — {d.filename}
              </span>
              <span className="tabular-nums text-slate-500">
                {Math.round(d.sizeBytes / 1024)} KB
              </span>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Applications" count={applications.length} granted={has('application.job')}>
        <ul className="space-y-1 text-sm">
          {applications.map((a) => (
            <li key={a.id} className="text-slate-300">
              <span className="text-slate-500">{a.siteDomain}</span> — {a.jobTitle}
              {a.jobUrl ? <span className="ml-2 text-xs text-slate-600">{a.jobUrl}</span> : null}
            </li>
          ))}
        </ul>
      </Section>

      <p className="text-xs text-slate-600">
        Not shown, and not reachable from here: uploaded file contents, writing samples, password
        hashes, and the encrypted API key. Those are never readable by any operator under any grant.
      </p>
    </div>
  );
}

function Section({
  title,
  count,
  granted,
  children,
}: {
  title: string;
  count: number;
  granted: boolean;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-lg border border-ink-800 bg-ink-900/30 p-4">
      <h2 className="mb-3 text-sm font-semibold text-white">
        {title}{' '}
        {granted ? <span className="ml-1 text-slate-500">({count})</span> : null}
      </h2>
      {/* An ungranted section says so. Rendering it as empty would read as
          "this user has none", which is a different and false statement. */}
      {!granted ? (
        <p className="text-sm text-slate-600">Not included in this grant.</p>
      ) : count === 0 ? (
        <p className="text-sm text-slate-600">Nothing recorded.</p>
      ) : (
        children
      )}
    </section>
  );
}

function Field({ label, value }: { label: string; value: string | null }) {
  if (!value) return null;
  return (
    <p className="text-sm">
      <span className="text-slate-500">{label}:</span> <span className="text-slate-300">{value}</span>
    </p>
  );
}
