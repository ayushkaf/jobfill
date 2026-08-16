'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Alert } from '@/components/alert';
import { postJson } from '@/lib/client/api';

export function CreateProfileForm() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);

    const form = new FormData(e.currentTarget);
    const res = await postJson<{ profile: { id: string } }>('/api/profiles', {
      name: form.get('name'),
      title: form.get('title'),
    });

    if (!res.ok) {
      setError(res.error);
      setBusy(false);
      return;
    }

    router.push(`/profiles/${res.data.profile.id}`);
    router.refresh();
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="btn-primary">
        New profile
      </button>
    );
  }

  return (
    <form onSubmit={onSubmit} className="w-full max-w-sm space-y-3 rounded-lg border border-ink-700 bg-ink-900/60 p-4">
      {error && <Alert>{error}</Alert>}

      <div>
        <label className="label" htmlFor="name">
          Profile name
        </label>
        <input
          id="name"
          name="name"
          required
          autoFocus
          maxLength={80}
          className="field"
          placeholder="Support Worker"
        />
      </div>

      <div>
        <label className="label" htmlFor="title">
          Role title <span className="normal-case text-slate-500">(optional)</span>
        </label>
        <input
          id="title"
          name="title"
          maxLength={120}
          className="field"
          placeholder="Disability Support Worker"
        />
      </div>

      <div className="flex gap-2">
        <button type="submit" disabled={busy} className="btn-primary">
          {busy ? 'Creating…' : 'Create'}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="btn-ghost">
          Cancel
        </button>
      </div>
    </form>
  );
}
