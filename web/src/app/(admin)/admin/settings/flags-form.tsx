'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Alert } from '@/components/alert';
import { postJson } from '@/lib/client/api';

type Initial = {
  aiEnabled: boolean;
  registrationOpen: boolean;
  maintenanceBanner: string;
  announcementBody: string;
};

export function FlagsForm({ initial }: { initial: Initial }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function save(patch: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    setSaved(false);

    const res = await postJson('/api/admin/flags', patch);
    setBusy(false);

    if (!res.ok) {
      setError(res.error);
      return;
    }
    setSaved(true);
    router.refresh();
  }

  return (
    <div className="space-y-6">
      {error && <Alert>{error}</Alert>}
      {saved && <Alert tone="success">Saved.</Alert>}

      <section className="card">
        <h2 className="text-sm font-medium uppercase tracking-wide text-slate-400">Kill switches</h2>

        <div className="mt-4 space-y-4">
          <div className="flex items-start justify-between gap-6">
            <div>
              <p className="text-sm text-slate-200">AI answering</p>
              <p className="mt-0.5 text-xs text-slate-500">
                Enforced server-side on every /decide and /draft call, so turning it off takes
                effect on the next attempt. Extensions fall back to saved answers plus the human
                with no error shown.
              </p>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => save({ aiEnabled: !initial.aiEnabled })}
              className={initial.aiEnabled ? 'btn-ghost shrink-0 text-red-400' : 'btn-primary shrink-0'}
            >
              {initial.aiEnabled ? 'Turn OFF' : 'Turn ON'}
            </button>
          </div>

          <div className="flex items-start justify-between gap-6 border-t border-ink-800 pt-4">
            <div>
              <p className="text-sm text-slate-200">Registration</p>
              <p className="mt-0.5 text-xs text-slate-500">
                Closing registration keeps the generic response shape, so it still reveals nothing
                about which addresses exist.
              </p>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => save({ registrationOpen: !initial.registrationOpen })}
              className={initial.registrationOpen ? 'btn-ghost shrink-0' : 'btn-primary shrink-0'}
            >
              {initial.registrationOpen ? 'Close' : 'Open'}
            </button>
          </div>
        </div>
      </section>

      <section className="card">
        <h2 className="text-sm font-medium uppercase tracking-wide text-slate-400">Maintenance banner</h2>
        <p className="mt-1 text-xs text-slate-500">
          Shown to every signed-in user. Deliberately not dismissible — an outage notice you can
          dismiss is one nobody reads. Leave blank to hide.
        </p>
        <form
          className="mt-4 flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            save({ maintenanceBanner: String(new FormData(e.currentTarget).get('maintenanceBanner') ?? '') });
          }}
        >
          <input name="maintenanceBanner" defaultValue={initial.maintenanceBanner} maxLength={500} className="field min-w-[18rem] flex-1" />
          <button type="submit" disabled={busy} className="btn-primary">Save</button>
        </form>
      </section>

      <section className="card">
        <h2 className="text-sm font-medium uppercase tracking-wide text-slate-400">Announcement</h2>
        <p className="mt-1 text-xs text-slate-500">
          Dismissible per user. Editing the text re-shows it to everyone who had dismissed the
          previous one.
        </p>
        <form
          className="mt-4 flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            save({ announcementBody: String(new FormData(e.currentTarget).get('announcementBody') ?? '') });
          }}
        >
          <input name="announcementBody" defaultValue={initial.announcementBody} maxLength={500} className="field min-w-[18rem] flex-1" />
          <button type="submit" disabled={busy} className="btn-primary">Save</button>
        </form>
      </section>
    </div>
  );
}
