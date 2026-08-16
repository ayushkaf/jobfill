import Link from 'next/link';
import { requireUser } from '@/lib/auth/session';
import { listProfiles } from '@/lib/profiles';
import { prisma } from '@/lib/db';
import { CreateProfileForm } from './create-profile-form';
import { ActivateButton } from './activate-button';

export default async function DashboardPage() {
  const user = await requireUser();
  const profiles = await listProfiles(user.id);

  const recentApplications = await prisma.applicationLog.findMany({
    where: { profile: { userId: user.id } },
    orderBy: { createdAt: 'desc' },
    take: 5,
    include: { profile: { select: { name: true } } },
  });

  const active = profiles.find((p) => p.isActive);

  return (
    <div className="space-y-10">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-white">Career profiles</h1>
          <p className="mt-1 text-sm text-slate-400">
            {active ? (
              <>
                The extension fills from{' '}
                <span className="font-medium text-accent-400">{active.name}</span>.
              </>
            ) : (
              'Create a profile to get started.'
            )}
          </p>
        </div>
        <CreateProfileForm />
      </div>

      {profiles.length === 0 ? (
        <div className="card text-center">
          <p className="text-sm text-slate-400">
            No profiles yet. Create one for each kind of role you apply for — say
            &ldquo;Support Worker&rdquo; and &ldquo;IT Worker&rdquo; — and give each its own resume
            and saved answers.
          </p>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {profiles.map((profile) => (
            <div
              key={profile.id}
              className={`card transition ${
                profile.isActive
                  ? 'border-accent-600/70 bg-accent-600/[0.07]'
                  : 'hover:border-ink-600'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <Link
                    href={`/profiles/${profile.id}`}
                    className="block truncate font-medium text-white hover:text-accent-400"
                  >
                    {profile.name}
                  </Link>
                  {profile.title && (
                    <p className="mt-0.5 truncate text-sm text-slate-400">{profile.title}</p>
                  )}
                </div>
                {profile.isActive && (
                  <span className="shrink-0 rounded-full bg-accent-600/20 px-2 py-0.5 text-xs font-medium text-accent-400">
                    Active
                  </span>
                )}
              </div>

              <dl className="mt-4 flex gap-5 text-xs text-slate-500">
                <div>
                  <dt className="inline">Documents </dt>
                  <dd className="inline font-medium text-slate-300">
                    {profile._count.documents}
                  </dd>
                </div>
                <div>
                  <dt className="inline">Saved answers </dt>
                  <dd className="inline font-medium text-slate-300">
                    {profile._count.answerRules}
                  </dd>
                </div>
                <div>
                  <dt className="inline">Applications </dt>
                  <dd className="inline font-medium text-slate-300">
                    {profile._count.applicationLogs}
                  </dd>
                </div>
              </dl>

              <div className="mt-5 flex items-center gap-3">
                <Link href={`/profiles/${profile.id}`} className="btn-ghost px-3 py-1.5 text-xs">
                  Edit
                </Link>
                {!profile.isActive && <ActivateButton profileId={profile.id} />}
              </div>
            </div>
          ))}
        </div>
      )}

      <section>
        <h2 className="text-sm font-medium uppercase tracking-wide text-slate-400">
          Recent applications
        </h2>
        {recentApplications.length === 0 ? (
          <p className="mt-3 text-sm text-slate-500">
            Nothing logged yet — the extension records each fill session here.
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-ink-800 rounded-lg border border-ink-700">
            {recentApplications.map((log) => (
              <li key={log.id} className="flex items-center justify-between gap-4 px-4 py-3">
                <div className="min-w-0">
                  <p className="truncate text-sm text-slate-200">{log.jobTitle ?? log.site}</p>
                  <p className="truncate text-xs text-slate-500">
                    {log.profile.name} · {log.site}
                  </p>
                </div>
                <p className="shrink-0 text-xs text-slate-500">
                  {log.filledCount} filled · {log.reviewCount} to review
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
