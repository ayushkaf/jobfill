import { ok, serverError } from '@/lib/http';
import { endSession } from '@/lib/auth/session';

export const runtime = 'nodejs';

export async function POST() {
  try {
    await endSession();
    return ok({ ok: true, next: '/login' });
  } catch (err) {
    return serverError('logout', err);
  }
}
