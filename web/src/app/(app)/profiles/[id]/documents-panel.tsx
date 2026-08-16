'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Alert } from '@/components/alert';
import { deleteJson, postJson, uploadFile } from '@/lib/client/api';
import { ACCEPT_ATTRIBUTE } from '@/lib/documents/file-rules';

type Doc = {
  id: string;
  label: string;
  filename: string;
  sizeBytes: number;
  isDefault: boolean;
  createdAt: Date;
};

type Props = {
  profileId: string;
  kind: 'resume' | 'coverLetter';
  heading: string;
  blurb: string;
  documents: Doc[];
};

const formatSize = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

export function DocumentsPanel({ profileId, kind, heading, blurb, documents }: Props) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onUpload(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const file = fileRef.current?.files?.[0];
    if (!file) {
      setError('Choose a file first.');
      return;
    }

    setBusy(true);
    setError(null);

    const form = new FormData();
    form.set('file', file);
    form.set('kind', kind);
    const label = String(new FormData(e.currentTarget).get('label') ?? '').trim();
    form.set('label', label || file.name);

    const res = await uploadFile(`/api/profiles/${profileId}/documents`, form);

    if (!res.ok) {
      setError(res.error);
      setBusy(false);
      return;
    }

    formRef.current?.reset();
    setBusy(false);
    router.refresh();
  }

  async function makeDefault(id: string) {
    setBusy(true);
    const res = await postJson(`/api/documents/${id}/default`);
    if (!res.ok) setError(res.error);
    setBusy(false);
    router.refresh();
  }

  async function remove(id: string, label: string) {
    if (!confirm(`Delete "${label}"? This removes the file from the server.`)) return;
    setBusy(true);
    const res = await deleteJson(`/api/documents/${id}`);
    if (!res.ok) setError(res.error);
    setBusy(false);
    router.refresh();
  }

  return (
    <section className="card">
      <h2 className="text-sm font-medium uppercase tracking-wide text-slate-400">{heading}</h2>
      <p className="mt-2 text-sm text-slate-500">{blurb}</p>

      {error && (
        <div className="mt-4">
          <Alert>{error}</Alert>
        </div>
      )}

      {documents.length > 0 && (
        <ul className="mt-4 divide-y divide-ink-800 rounded-md border border-ink-700">
          {documents.map((doc) => (
            <li key={doc.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <a
                    href={`/api/documents/${doc.id}`}
                    className="truncate text-sm text-slate-200 hover:text-accent-400"
                  >
                    {doc.label}
                  </a>
                  {doc.isDefault && (
                    <span className="shrink-0 rounded bg-accent-600/20 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-accent-400">
                      Default
                    </span>
                  )}
                </div>
                <p className="truncate text-xs text-slate-500">
                  {doc.filename} · {formatSize(doc.sizeBytes)}
                </p>
              </div>

              <div className="flex shrink-0 items-center gap-3 text-xs">
                {!doc.isDefault && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => makeDefault(doc.id)}
                    className="text-slate-400 hover:text-white disabled:opacity-50"
                  >
                    Make default
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => remove(doc.id, doc.label)}
                  className="text-red-400 hover:text-red-300 disabled:opacity-50"
                >
                  Delete
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <form ref={formRef} onSubmit={onUpload} className="mt-4 flex flex-wrap items-end gap-3">
        <div className="min-w-[12rem] flex-1">
          <label className="label" htmlFor={`${kind}-label`}>
            Label
          </label>
          <input
            id={`${kind}-label`}
            name="label"
            maxLength={80}
            className="field"
            placeholder={kind === 'resume' ? 'IT_Resume_2026' : 'General cover letter'}
          />
        </div>
        <div className="min-w-[12rem] flex-1">
          <label className="label" htmlFor={`${kind}-file`}>
            File <span className="normal-case text-slate-500">(PDF or Word, max 5 MB)</span>
          </label>
          <input
            id={`${kind}-file`}
            ref={fileRef}
            type="file"
            accept={ACCEPT_ATTRIBUTE}
            required
            className="field file:mr-3 file:rounded file:border-0 file:bg-ink-700 file:px-3 file:py-1 file:text-xs file:text-slate-200"
          />
        </div>
        <button type="submit" disabled={busy} className="btn-primary">
          {busy ? 'Uploading…' : 'Upload'}
        </button>
      </form>
    </section>
  );
}
