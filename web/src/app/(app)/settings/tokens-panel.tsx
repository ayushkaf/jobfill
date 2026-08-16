'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Alert } from '@/components/alert';
import { deleteJson, postJson } from '@/lib/client/api';

type Token = {
  id: string;
  label: string;
  createdAt: string;
  lastUsedAt: string | null;
};

export function TokensPanel({ tokens, apiBaseUrl }: { tokens: Token[]; apiBaseUrl: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);

  async function create(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setFresh(null);

    const form = e.currentTarget;
    const label = String(new FormData(form).get('label') ?? '');
    const res = await postJson<{ token: { token: string } }>('/api/tokens', { label });

    if (!res.ok) {
      setError(res.error);
      setBusy(false);
      return;
    }

    form.reset();
    setFresh(res.data.token.token);
    setBusy(false);
    router.refresh();
  }

  async function revoke(id: string, label: string) {
    if (!confirm(`Revoke "${label}"? Any extension using it stops working immediately.`)) return;
    setBusy(true);
    const res = await deleteJson(`/api/tokens/${id}`);
    if (!res.ok) setError(res.error);
    setBusy(false);
    router.refresh();
  }

  return (
    <section className="card">
      <h2 className="text-sm font-medium uppercase tracking-wide text-slate-400">
        Extension pairing
      </h2>
      <p className="mt-2 text-sm text-slate-500">
        Paste both of these into the JobFill extension&apos;s options page. Tokens are separate from
        your login — revoking one never signs you out.
      </p>

      <div className="mt-4">
        <span className="label">API base URL</span>
        <code className="block truncate rounded-md border border-ink-700 bg-ink-950 px-3 py-2 font-mono text-sm text-slate-300">
          {apiBaseUrl}
        </code>
      </div>

      {error && (
        <div className="mt-4">
          <Alert>{error}</Alert>
        </div>
      )}

      {fresh && (
        <div className="mt-4 rounded-md border border-accent-600/50 bg-accent-600/10 p-4">
          <p className="text-sm font-medium text-accent-400">
            Copy this now — it is never shown again.
          </p>
          <code className="mt-2 block break-all rounded bg-ink-950 px-3 py-2 font-mono text-xs text-slate-200">
            {fresh}
          </code>
          <button
            type="button"
            onClick={() => navigator.clipboard?.writeText(fresh)}
            className="btn-ghost mt-3 px-3 py-1.5 text-xs"
          >
            Copy to clipboard
          </button>
        </div>
      )}

      {tokens.length > 0 && (
        <ul className="mt-4 divide-y divide-ink-800 rounded-md border border-ink-700">
          {tokens.map((token) => (
            <li key={token.id} className="flex items-center justify-between gap-4 px-4 py-3">
              <div className="min-w-0">
                <p className="truncate text-sm text-slate-200">{token.label}</p>
                <p className="text-xs text-slate-500">
                  {token.lastUsedAt
                    ? `last used ${new Date(token.lastUsedAt).toLocaleString('en-AU')}`
                    : 'never used'}
                </p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => revoke(token.id, token.label)}
                className="shrink-0 text-xs text-red-400 hover:text-red-300 disabled:opacity-50"
              >
                Revoke
              </button>
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={create} className="mt-4 flex flex-wrap items-end gap-3">
        <div className="min-w-[14rem] flex-1">
          <label className="label" htmlFor="token-label">
            New token label
          </label>
          <input
            id="token-label"
            name="label"
            required
            maxLength={60}
            className="field"
            placeholder="Chrome on laptop"
          />
        </div>
        <button type="submit" disabled={busy} className="btn-primary">
          {busy ? 'Generating…' : 'Generate token'}
        </button>
      </form>
    </section>
  );
}
