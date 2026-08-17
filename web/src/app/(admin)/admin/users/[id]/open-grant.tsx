'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

const CATEGORIES = [
  'user-reported-bug',
  'data-correction',
  'billing-dispute',
  'abuse-investigation',
  'legal-request',
] as const;

const GROUPS = [
  { id: 'profile.freetext', label: 'Profile text (work rights, salary, skills, AI notes)' },
  { id: 'answerRule.content', label: 'Saved answers' },
  { id: 'decision.content', label: 'Cached AI decisions' },
  { id: 'document.naming', label: 'Document names and sizes' },
  { id: 'application.job', label: 'Applications (site, title, URL)' },
] as const;

/**
 * Open a support grant.
 *
 * The form asks for the password on purpose. It is not a second authentication
 * factor for the account — the session is already admin — it is a check that
 * the person at the keyboard is the person the audit row is about to name.
 */
export function OpenGrant({ subjectId, subjectEmail }: { subjectId: string; subjectEmail: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [groups, setGroups] = useState<string[]>([]);

  async function submit(form: FormData) {
    setBusy(true);
    setError(null);

    const res = await fetch('/api/admin/support', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        kind: 'open',
        subjectId,
        category: form.get('category'),
        reference: form.get('reference') || undefined,
        password: form.get('password'),
        groups,
      }),
    });
    const body = await res.json().catch(() => ({}));

    setBusy(false);
    if (!res.ok) {
      setError(body?.error ?? 'Could not open the grant.');
      return;
    }
    router.push(`/admin/support/${body.grantId}`);
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded border border-red-800 px-3 py-1.5 text-sm text-red-300 transition hover:bg-red-950/40"
      >
        Open a support grant…
      </button>
    );
  }

  return (
    <form action={submit} className="space-y-4 rounded-lg border border-red-900 bg-red-950/20 p-4">
      <div>
        <p className="text-sm font-medium text-red-200">
          Read {subjectEmail}&rsquo;s saved answers and profile text
        </p>
        <p className="mt-1 text-xs text-red-300/70">
          15 minutes. Logged permanently. The user is emailed immediately. Never exposes files,
          writing samples, or passwords.
        </p>
      </div>

      <fieldset className="space-y-1">
        <legend className="text-xs uppercase tracking-wide text-slate-500">Reason</legend>
        <select
          name="category"
          required
          className="w-full rounded border border-ink-700 bg-ink-900 px-2 py-1.5 text-sm text-slate-200"
        >
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c.replace(/-/g, ' ')}
            </option>
          ))}
        </select>
      </fieldset>

      <fieldset className="space-y-1">
        <legend className="text-xs uppercase tracking-wide text-slate-500">
          What you need to see
        </legend>
        {GROUPS.map((g) => (
          <label key={g.id} className="flex items-start gap-2 text-sm text-slate-300">
            <input
              type="checkbox"
              className="mt-1"
              checked={groups.includes(g.id)}
              onChange={(e) =>
                setGroups((prev) =>
                  e.target.checked ? [...prev, g.id] : prev.filter((x) => x !== g.id),
                )
              }
            />
            {g.label}
          </label>
        ))}
      </fieldset>

      <label className="block space-y-1">
        <span className="text-xs uppercase tracking-wide text-slate-500">Ticket reference</span>
        <input
          name="reference"
          maxLength={120}
          placeholder="optional"
          className="w-full rounded border border-ink-700 bg-ink-900 px-2 py-1.5 text-sm text-slate-200"
        />
      </label>

      <label className="block space-y-1">
        <span className="text-xs uppercase tracking-wide text-slate-500">Your password</span>
        <input
          name="password"
          type="password"
          required
          autoComplete="current-password"
          className="w-full rounded border border-ink-700 bg-ink-900 px-2 py-1.5 text-sm text-slate-200"
        />
      </label>

      {error ? <p className="text-sm text-red-400">{error}</p> : null}

      <div className="flex gap-2">
        <button
          type="submit"
          disabled={busy || groups.length === 0}
          className="rounded bg-red-700 px-3 py-1.5 text-sm font-medium text-white transition hover:bg-red-600 disabled:opacity-40"
        >
          {busy ? 'Opening…' : 'Open grant'}
        </button>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="rounded border border-ink-700 px-3 py-1.5 text-sm text-slate-400"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
