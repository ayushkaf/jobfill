'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Alert, FieldError } from '@/components/alert';
import { postJson } from '@/lib/client/api';

export default function RegisterPage() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setFields({});

    const form = new FormData(e.currentTarget);
    const res = await postJson<{ next: string }>('/api/auth/register', {
      email: form.get('email'),
      password: form.get('password'),
    });

    if (!res.ok) {
      setError(res.error);
      setFields(res.fields ?? {});
      setBusy(false);
      return;
    }

    router.push(res.data.next ?? '/verify');
  }

  return (
    <div className="card">
      <h1 className="text-lg font-semibold text-white">Create your account</h1>
      <p className="mt-1 text-sm text-slate-400">
        We&apos;ll email you a 6-digit code to confirm the address.
      </p>

      <form onSubmit={onSubmit} className="mt-6 space-y-4">
        {error && <Alert>{error}</Alert>}

        <div>
          <label className="label" htmlFor="email">
            Email
          </label>
          <input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            required
            className="field"
            placeholder="you@example.com"
          />
          <FieldError message={fields.email} />
        </div>

        <div>
          <label className="label" htmlFor="password">
            Password
          </label>
          <input
            id="password"
            name="password"
            type="password"
            autoComplete="new-password"
            required
            minLength={10}
            className="field"
            placeholder="At least 10 characters"
          />
          <FieldError message={fields.password} />
        </div>

        <button type="submit" disabled={busy} className="btn-primary w-full">
          {busy ? 'Sending code…' : 'Create account'}
        </button>
      </form>

      <p className="mt-6 text-center text-sm text-slate-400">
        Already have an account?{' '}
        <Link href="/login" className="text-accent-400 hover:underline">
          Sign in
        </Link>
      </p>
    </div>
  );
}
