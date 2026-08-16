'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { postJson } from '@/lib/client/api';

export function ActivateButton({ profileId }: { profileId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  return (
    <button
      type="button"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        const res = await postJson(`/api/profiles/${profileId}/activate`);
        if (res.ok) router.refresh();
        setBusy(false);
      }}
      className="btn-ghost px-3 py-1.5 text-xs"
    >
      {busy ? 'Switching…' : 'Make active'}
    </button>
  );
}
