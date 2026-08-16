'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { deleteJson, postJson } from '@/lib/client/api';

export function ProfileActions({
  profileId,
  isActive,
  name,
}: {
  profileId: string;
  isActive: boolean;
  name: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  return (
    <div className="flex items-center gap-3">
      {!isActive && (
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            await postJson(`/api/profiles/${profileId}/activate`);
            setBusy(false);
            router.refresh();
          }}
          className="btn-ghost"
        >
          Make active
        </button>
      )}

      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          if (
            !confirm(
              `Delete the "${name}" profile?\n\nIts resumes, saved answers and application history are deleted too. This cannot be undone.`,
            )
          ) {
            return;
          }
          setBusy(true);
          const res = await deleteJson(`/api/profiles/${profileId}`);
          setBusy(false);
          if (res.ok) {
            router.push('/dashboard');
            router.refresh();
          }
        }}
        className="text-sm text-red-400 transition hover:text-red-300 disabled:opacity-50"
      >
        Delete profile
      </button>
    </div>
  );
}
