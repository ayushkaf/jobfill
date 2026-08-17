'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

/**
 * Close a grant explicitly.
 *
 * Navigating away deliberately does NOT close it: a grant that ended whenever
 * the browser unloaded would make the audit window shorter than the real access
 * window, and an honest log is worth more than a tidy one. Grants end by this
 * button or by expiry.
 */
export function EndGrantButton({ grantId }: { grantId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function end() {
    setBusy(true);
    await fetch('/api/admin/support', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'close', grantId }),
    });
    router.push('/admin/support');
    router.refresh();
  }

  return (
    <button
      type="button"
      onClick={end}
      disabled={busy}
      className="rounded border border-red-300 px-3 py-1.5 text-sm font-medium text-red-100 transition hover:bg-red-800 disabled:opacity-50"
    >
      {busy ? 'Ending…' : 'End now'}
    </button>
  );
}
