import { redirect } from 'next/navigation';
import { getPending } from '@/lib/auth/session';
import { VerifyForm } from './verify-form';

export default async function VerifyPage() {
  const pending = await getPending();
  // No pending challenge means the first factor was never cleared in this
  // browser — there is nothing to verify.
  if (!pending) redirect('/login');

  return <VerifyForm email={pending.email} purpose={pending.purpose} />;
}
