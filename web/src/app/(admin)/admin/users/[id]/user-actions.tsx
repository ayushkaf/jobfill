'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { postJson } from '@/lib/client/api';

type Kind = 'disable' | 'enable' | 'revoke-sessions' | 'revoke-token' | 'promote' | 'demote';

const CONFIRM: Record<Kind, string | null> = {
  disable: 'Disable this account? Their extension stops working immediately and they are logged out.',
  enable: null,
  'revoke-sessions': 'Log this user out of every browser?',
  'revoke-token': 'Revoke this extension token? It stops working immediately.',
  promote: 'Grant admin? They will be able to see the console and act on other accounts.',
  demote: 'Remove admin from this account?',
};

export function UserActions({
  kind,
  targetId,
  label,
  danger,
}: {
  kind: Kind;
  targetId: string;
  label: string;
  danger?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    const confirmText = CONFIRM[kind];
    if (confirmText && !confirm(confirmText)) return;

    // Disabling asks for a reason, which lands in the audit record.
    let reason: string | undefined;
    if (kind === 'disable') {
      const entered = prompt('Reason (recorded in the audit log):');
      if (entered === null) return;
      reason = entered;
    }

    setBusy(true);
    setError(null);

    const res = await postJson('/api/admin/actions', { kind, targetId, reason });
    setBusy(false);

    if (!res.ok) {
      setError(res.error);
      return;
    }
    router.refresh();
  }

  return (
    <span className="inline-flex flex-col">
      <button
        type="button"
        disabled={busy}
        onClick={run}
        className={danger ? 'btn-ghost text-red-400 hover:text-red-300' : 'btn-ghost'}
      >
        {busy ? 'Working…' : label}
      </button>
      {error && <span className="mt-1 text-xs text-red-300">{error}</span>}
    </span>
  );
}
