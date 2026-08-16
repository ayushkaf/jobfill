'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Alert } from '@/components/alert';
import { deleteJson, patchJson, postJson } from '@/lib/client/api';

type Rule = {
  id: string;
  keywords: string;
  answer: string;
  source: string;
  timesUsed: number;
};

export function AnswerRulesPanel({ profileId, rules }: { profileId: string; rules: Rule[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);

  async function add(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);

    const form = e.currentTarget;
    const data = new FormData(form);
    const res = await postJson('/api/answer-rules', {
      profileId,
      keywords: String(data.get('keywords') ?? ''),
      answer: String(data.get('answer') ?? ''),
    });

    if (!res.ok) {
      setError(res.error);
      setBusy(false);
      return;
    }

    form.reset();
    setBusy(false);
    router.refresh();
  }

  async function save(id: string, e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);

    const data = new FormData(e.currentTarget);
    const res = await patchJson(`/api/answer-rules/${id}`, {
      keywords: String(data.get('keywords') ?? ''),
      answer: String(data.get('answer') ?? ''),
    });

    if (!res.ok) setError(res.error);
    else setEditing(null);

    setBusy(false);
    router.refresh();
  }

  async function remove(id: string) {
    if (!confirm('Delete this saved answer?')) return;
    setBusy(true);
    const res = await deleteJson(`/api/answer-rules/${id}`);
    if (!res.ok) setError(res.error);
    setBusy(false);
    router.refresh();
  }

  return (
    <section className="card">
      <h2 className="text-sm font-medium uppercase tracking-wide text-slate-400">Saved answers</h2>
      <p className="mt-2 text-sm text-slate-500">
        A rule fires when <em>every</em> one of its keywords appears in the question. When two rules
        match, the one with more keywords wins — so keep them specific. The extension adds rules here
        automatically each time you answer something new.
      </p>

      {error && (
        <div className="mt-4">
          <Alert>{error}</Alert>
        </div>
      )}

      {rules.length > 0 && (
        <ul className="mt-4 space-y-2">
          {rules.map((rule) =>
            editing === rule.id ? (
              <li key={rule.id} className="rounded-md border border-accent-600/50 bg-ink-900 p-4">
                <form onSubmit={(e) => save(rule.id, e)} className="space-y-3">
                  <div>
                    <label className="label">Keywords (comma-separated, all must match)</label>
                    <input name="keywords" defaultValue={rule.keywords} className="field" required />
                  </div>
                  <div>
                    <label className="label">Answer</label>
                    <textarea name="answer" defaultValue={rule.answer} rows={3} className="field resize-y" required />
                  </div>
                  <div className="flex gap-2">
                    <button type="submit" disabled={busy} className="btn-primary px-3 py-1.5 text-xs">
                      Save
                    </button>
                    <button type="button" onClick={() => setEditing(null)} className="btn-ghost px-3 py-1.5 text-xs">
                      Cancel
                    </button>
                  </div>
                </form>
              </li>
            ) : (
              <li
                key={rule.id}
                className="flex flex-wrap items-start justify-between gap-3 rounded-md border border-ink-700 px-4 py-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {rule.keywords.split(',').map((k) => (
                      <span
                        key={k}
                        className="rounded bg-ink-700 px-1.5 py-0.5 font-mono text-[11px] text-slate-300"
                      >
                        {k.trim()}
                      </span>
                    ))}
                    {rule.source === 'learned' && (
                      <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-sky-300">
                        learned
                      </span>
                    )}
                  </div>
                  <p className="mt-2 whitespace-pre-wrap text-sm text-slate-300">{rule.answer}</p>
                  <p className="mt-1 text-xs text-slate-500">
                    used {rule.timesUsed} {rule.timesUsed === 1 ? 'time' : 'times'}
                  </p>
                </div>

                <div className="flex shrink-0 gap-3 text-xs">
                  <button
                    type="button"
                    onClick={() => setEditing(rule.id)}
                    className="text-slate-400 hover:text-white"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => remove(rule.id)}
                    className="text-red-400 hover:text-red-300 disabled:opacity-50"
                  >
                    Delete
                  </button>
                </div>
              </li>
            ),
          )}
        </ul>
      )}

      <form onSubmit={add} className="mt-5 space-y-3 border-t border-ink-800 pt-5">
        <div>
          <label className="label" htmlFor="new-keywords">
            Keywords
          </label>
          <input
            id="new-keywords"
            name="keywords"
            required
            className="field"
            placeholder="police, check"
          />
        </div>
        <div>
          <label className="label" htmlFor="new-answer">
            Answer
          </label>
          <textarea
            id="new-answer"
            name="answer"
            required
            rows={2}
            className="field resize-y"
            placeholder="Yes"
          />
        </div>
        <button type="submit" disabled={busy} className="btn-primary">
          {busy ? 'Saving…' : 'Add saved answer'}
        </button>
      </form>
    </section>
  );
}
