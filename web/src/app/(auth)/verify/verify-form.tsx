'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Alert } from '@/components/alert';
import { postJson } from '@/lib/client/api';

type Props = { email: string; purpose: 'signup' | 'login' | 'reset' };

export function VerifyForm({ email, purpose }: Props) {
  const router = useRouter();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [resending, setResending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);

    const res = await postJson<{ next: string }>('/api/auth/verify', { code });

    if (!res.ok) {
      setError(res.error);
      setCode('');
      setBusy(false);
      // The pending cookie is gone in these cases; send them back to start.
      if (res.error.toLowerCase().includes('sign in again')) {
        setTimeout(() => router.push('/login'), 1800);
      }
      return;
    }

    // refresh() so the layout re-reads the new session cookie server-side.
    router.push(res.data.next ?? '/dashboard');
    router.refresh();
  }

  async function onResend() {
    setResending(true);
    setError(null);
    setNotice(null);

    const res = await postJson('/api/auth/resend');
    if (res.ok) setNotice('A new code is on its way.');
    else setError(res.error);

    setResending(false);
  }

  return (
    <div className="card">
      <h1 className="text-lg font-semibold text-white">
        {purpose === 'signup' ? 'Confirm your email' : 'Enter your sign-in code'}
      </h1>
      <p className="mt-1 text-sm text-slate-400">
        We sent a 6-digit code to <span className="text-slate-200">{email}</span>. It expires in 10
        minutes.
      </p>

      <form onSubmit={onSubmit} className="mt-6 space-y-4">
        {error && <Alert>{error}</Alert>}
        {notice && <Alert tone="success">{notice}</Alert>}

        <div>
          <label className="label" htmlFor="code">
            Verification code
          </label>
          <input
            id="code"
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
            required
            maxLength={6}
            className="otp-input"
            placeholder="000000"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
          />
        </div>

        <button type="submit" disabled={busy || code.length !== 6} className="btn-primary w-full">
          {busy ? 'Verifying…' : 'Verify'}
        </button>
      </form>

      <div className="mt-6 flex items-center justify-between text-sm">
        <button
          type="button"
          onClick={onResend}
          disabled={resending}
          className="text-accent-400 hover:underline disabled:opacity-50 disabled:hover:no-underline"
        >
          {resending ? 'Sending…' : 'Resend code'}
        </button>
        <a href="/login" className="text-slate-400 hover:text-slate-200">
          Start over
        </a>
      </div>

      <p className="mt-6 border-t border-ink-700 pt-4 text-xs text-slate-500">
        Running the dev mailer? The code is printed in the terminal where{' '}
        <code className="font-mono text-slate-400">npm run dev</code> is running.
      </p>
    </div>
  );
}
