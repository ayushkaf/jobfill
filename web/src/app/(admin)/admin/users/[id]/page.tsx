import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireAdminPage } from '@/lib/admin/guard';
import { adminGetUser } from '@/lib/admin/lens';
import { auditList } from '@/lib/admin/audit';
import { UserActions } from './user-actions';
import { OpenGrant } from './open-grant';

export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ id: string }> };

const BAND_LABEL = { empty: 'none', short: 'short', ok: 'set' } as const;

export default async function AdminUserPage({ params }: Props) {
  const ctx = await requireAdminPage();
  const { id } = await params;

  // adminGetUser audits the view itself — reading a user's record is an action.
  const user = await adminGetUser({ actor: ctx.actor, userId: id });
  if (!user) notFound();

  const history = await auditList({ targetId: id, limit: 30 });

  return (
    <div className="space-y-8">
      <div>
        <Link href="/admin/users" className="text-sm text-slate-500 hover:text-slate-300">← Users</Link>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold text-white">{user.email}</h1>
          {user.role === 'admin' && (
            <span className="rounded bg-amber-500/20 px-2 py-0.5 text-xs uppercase text-amber-300">admin</span>
          )}
          {user.disabledAt && (
            <span className="rounded bg-red-500/20 px-2 py-0.5 text-xs uppercase text-red-300">disabled</span>
          )}
        </div>
        {user.disabledReason && (
          <p className="mt-1 text-sm text-red-300">Reason: {user.disabledReason}</p>
        )}
      </div>

      <section className="card">
        <h2 className="text-sm font-medium uppercase tracking-wide text-slate-400">Account</h2>
        <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-3">
          <div><dt className="text-slate-500">Verified</dt><dd className="text-slate-200">{user.emailVerifiedAt ? user.emailVerifiedAt.toLocaleDateString('en-AU') : 'no'}</dd></div>
          <div><dt className="text-slate-500">Member since</dt><dd className="text-slate-200">{user.createdAt.toLocaleDateString('en-AU')}</dd></div>
          <div><dt className="text-slate-500">Last seen</dt><dd className="text-slate-200">{user.lastSeenAt?.toLocaleString('en-AU') ?? '—'}</dd></div>
          <div><dt className="text-slate-500">AI key</dt><dd className="text-slate-200">{user.hasAnthropicKey ? 'configured' : 'none'}</dd></div>
          <div><dt className="text-slate-500">Documents</dt><dd className="text-slate-200">{user.counts.documents}</dd></div>
          <div><dt className="text-slate-500">Applications</dt><dd className="text-slate-200">{user.counts.applications}</dd></div>
        </dl>
      </section>

      <section className="card">
        <h2 className="text-sm font-medium uppercase tracking-wide text-slate-400">Profiles</h2>
        <p className="mt-1 text-xs text-slate-500">
          Labelled by ordinal. Profile names are user-authored text and are not shown outside a
          support view.
        </p>
        <ul className="mt-4 divide-y divide-ink-800 text-sm">
          {user.profiles.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
              <span className="text-slate-300">
                Profile {p.ordinal}{' '}
                {p.isActive && <span className="text-accent-400">· active</span>}
              </span>
              <span className="text-xs text-slate-500">
                {p.counts.documents} docs · {p.counts.answerRules} answers ·{' '}
                {p.counts.applications} apps · writing sample: {BAND_LABEL[p.writingSample]}
              </span>
            </li>
          ))}
          {user.profiles.length === 0 && <li className="py-2 text-slate-500">No profiles.</li>}
        </ul>
      </section>

      <section className="card">
        <h2 className="text-sm font-medium uppercase tracking-wide text-slate-400">Extension tokens</h2>
        <ul className="mt-4 divide-y divide-ink-800 text-sm">
          {user.tokens.map((t) => (
            <li key={t.id} className="flex items-center justify-between gap-3 py-2">
              <span className="text-slate-400">
                created {t.createdAt.toLocaleDateString('en-AU')} ·{' '}
                {t.lastUsedAt ? `last used ${t.lastUsedAt.toLocaleDateString('en-AU')}` : 'never used'}
              </span>
              {t.revokedAt ? (
                <span className="text-xs text-slate-600">revoked</span>
              ) : (
                <UserActions kind="revoke-token" targetId={t.id} label="Revoke" />
              )}
            </li>
          ))}
          {user.tokens.length === 0 && <li className="py-2 text-slate-500">No tokens.</li>}
        </ul>
      </section>

      <section className="card">
        <h2 className="text-sm font-medium uppercase tracking-wide text-slate-400">Actions</h2>
        <div className="mt-4 flex flex-wrap gap-3">
          <UserActions kind={user.disabledAt ? 'enable' : 'disable'} targetId={user.id} label={user.disabledAt ? 'Enable account' : 'Disable account'} danger={!user.disabledAt} />
          <UserActions kind="revoke-sessions" targetId={user.id} label="Force logout" />
          <UserActions
            kind={user.role === 'admin' ? 'demote' : 'promote'}
            targetId={user.id}
            label={user.role === 'admin' ? 'Remove admin' : 'Make admin'}
          />
        </div>
        <p className="mt-3 text-xs text-slate-500">
          You cannot change your own role or disable your own account, and the last remaining admin
          cannot be removed.
        </p>
      </section>

      <section className="card">
        <h2 className="text-sm font-medium uppercase tracking-wide text-slate-400">
          Support access
        </h2>
        <p className="mt-2 text-xs text-slate-500">
          Nothing above this line shows what this user wrote — only counts, bands and timestamps.
          Reading their saved answers or profile text requires a time-boxed grant, which emails
          them and is logged permanently.
        </p>
        <div className="mt-4">
          <OpenGrant subjectId={user.id} subjectEmail={user.email} />
        </div>
      </section>

      <section className="card">
        <h2 className="text-sm font-medium uppercase tracking-wide text-slate-400">
          Audit trail for this account
        </h2>
        <ul className="mt-4 divide-y divide-ink-800 text-sm">
          {history.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
              <span className="text-slate-300">{a.action}</span>
              <span className="text-xs text-slate-500">
                {a.actorEmail} · {a.createdAt.toLocaleString('en-AU')}
                {!a.sealValid && <span className="ml-2 text-red-400">seal invalid</span>}
              </span>
            </li>
          ))}
          {history.length === 0 && <li className="py-2 text-slate-500">Nothing recorded yet.</li>}
        </ul>
      </section>
    </div>
  );
}
