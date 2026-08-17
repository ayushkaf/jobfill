'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

/** Every action here is audit-logged server-side; none is reversible silently. */
export function SiteActions({
  host,
  status,
  feedbackId,
}: {
  host: string;
  status: string;
  feedbackId?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function act(kind: string, reason?: string) {
    setBusy(true);
    await fetch('/api/admin/sites', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind, host, feedbackId, reason }),
    });
    setBusy(false);
    router.refresh();
  }

  const btn = 'rounded border border-ink-700 px-2 py-1 text-xs text-slate-300 disabled:opacity-40';

  if (feedbackId) {
    return (
      <div className="flex gap-2">
        <button className={btn} disabled={busy} onClick={() => void act('feedback-actioned')}>
          Mark actioned
        </button>
        <button className={btn} disabled={busy} onClick={() => void act('feedback-dismissed')}>
          Dismiss
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap gap-2">
      {status !== 'global' && status !== 'disabled' && (
        <button className={btn} disabled={busy} onClick={() => void act('promote')}>
          Promote to global
        </button>
      )}
      {status === 'global' && (
        <button className={btn} disabled={busy} onClick={() => void act('demote')}>
          Demote
        </button>
      )}
      {status !== 'disabled' ? (
        <button
          className={`${btn} border-red-800 text-red-300`}
          disabled={busy}
          onClick={() => {
            const reason = window.prompt(`Ban ${host} for everyone. Reason?`);
            if (reason) void act('ban', reason);
          }}
        >
          Ban domain
        </button>
      ) : (
        <button className={btn} disabled={busy} onClick={() => void act('unban')}>
          Unban
        </button>
      )}
    </div>
  );
}
