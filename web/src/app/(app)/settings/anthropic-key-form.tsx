'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Alert } from '@/components/alert';
import { deleteJson, postJson } from '@/lib/client/api';

export function AnthropicKeyForm({ configured }: { configured: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSaved(false);

    const form = e.currentTarget;
    const res = await postJson('/api/account/anthropic-key', {
      apiKey: String(new FormData(form).get('apiKey') ?? ''),
    });

    if (!res.ok) {
      setError(res.error);
      setBusy(false);
      return;
    }

    form.reset();
    setSaved(true);
    setBusy(false);
    router.refresh();
  }

  async function remove() {
    if (!confirm('Remove your Anthropic key? AI drafting will stop working.')) return;
    setBusy(true);
    const res = await deleteJson('/api/account/anthropic-key');
    if (!res.ok) setError(res.error);
    setBusy(false);
    router.refresh();
  }

  return (
    <div className="mt-4 max-w-lg space-y-4">
      {error && <Alert>{error}</Alert>}
      {saved && <Alert tone="success">Key saved and encrypted.</Alert>}

      {configured ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-ink-700 px-4 py-3">
          <div>
            <p className="text-sm text-slate-200">A key is configured.</p>
            <p className="text-xs text-slate-500">
              Stored encrypted. It is never shown again and never sent to the extension.
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={remove}
            className="text-xs text-red-400 hover:text-red-300 disabled:opacity-50"
          >
            Remove
          </button>
        </div>
      ) : (
        <p className="text-sm text-slate-400">
          No key configured — free-text questions will be left for you to answer.
        </p>
      )}

      <form onSubmit={save} className="flex flex-wrap items-end gap-3">
        <div className="min-w-[16rem] flex-1">
          <label className="label" htmlFor="apiKey">
            {configured ? 'Replace key' : 'Anthropic API key'}
          </label>
          <input
            id="apiKey"
            name="apiKey"
            type="password"
            required
            spellCheck={false}
            autoComplete="off"
            className="field font-mono"
            placeholder="sk-ant-…"
          />
        </div>
        <button type="submit" disabled={busy} className="btn-primary">
          {busy ? 'Saving…' : 'Save key'}
        </button>
      </form>

      <p className="text-xs text-slate-500">
        Used only to draft answers to free-text questions, on your behalf, from your own profile.
        Drafts are always marked for review — JobFill never submits anything.
      </p>
    </div>
  );
}
