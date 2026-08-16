'use client';

import { useRef, useState } from 'react';
import { Alert, FieldError } from '@/components/alert';
import { postJson } from '@/lib/client/api';

export function ChangePasswordForm() {
  const formRef = useRef<HTMLFormElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [fields, setFields] = useState<Record<string, string>>({});

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setDone(false);
    setFields({});

    const form = new FormData(e.currentTarget);
    const newPassword = String(form.get('newPassword') ?? '');

    if (newPassword !== String(form.get('confirmPassword') ?? '')) {
      setFields({ confirmPassword: 'Passwords do not match.' });
      setBusy(false);
      return;
    }

    const res = await postJson('/api/account/password', {
      currentPassword: form.get('currentPassword'),
      newPassword,
    });

    if (!res.ok) {
      setError(res.error);
      setFields(res.fields ?? {});
      setBusy(false);
      return;
    }

    formRef.current?.reset();
    setDone(true);
    setBusy(false);
  }

  return (
    <form ref={formRef} onSubmit={onSubmit} className="mt-4 max-w-sm space-y-4">
      {error && <Alert>{error}</Alert>}
      {done && <Alert tone="success">Password updated.</Alert>}

      <div>
        <label className="label" htmlFor="currentPassword">
          Current password
        </label>
        <input
          id="currentPassword"
          name="currentPassword"
          type="password"
          autoComplete="current-password"
          required
          className="field"
        />
        <FieldError message={fields.currentPassword} />
      </div>

      <div>
        <label className="label" htmlFor="newPassword">
          New password
        </label>
        <input
          id="newPassword"
          name="newPassword"
          type="password"
          autoComplete="new-password"
          required
          minLength={10}
          className="field"
          placeholder="At least 10 characters"
        />
        <FieldError message={fields.newPassword} />
      </div>

      <div>
        <label className="label" htmlFor="confirmPassword">
          Confirm new password
        </label>
        <input
          id="confirmPassword"
          name="confirmPassword"
          type="password"
          autoComplete="new-password"
          required
          minLength={10}
          className="field"
        />
        <FieldError message={fields.confirmPassword} />
      </div>

      <button type="submit" disabled={busy} className="btn-primary">
        {busy ? 'Updating…' : 'Update password'}
      </button>
    </form>
  );
}
