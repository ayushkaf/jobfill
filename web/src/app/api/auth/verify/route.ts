import { prisma } from '@/lib/db';
import { fail, ok, readJson, serverError } from '@/lib/http';
import { consumeOtp } from '@/lib/auth/otp';
import { clearPending, getPending, startSession } from '@/lib/auth/session';
import { verifySchema } from '@/lib/validation/auth';

export const runtime = 'nodejs';

/**
 * POST /api/auth/verify — second factor. Consumes the code and issues the
 * session. The user id comes from the signed pending cookie, never the body,
 * so this cannot be pointed at an arbitrary account.
 */
export async function POST(req: Request) {
  const parsed = await readJson(req, verifySchema);
  if (!parsed.ok) return parsed.response;

  try {
    const pending = await getPending();
    if (!pending) {
      return fail(401, 'Your verification session expired. Please sign in again.');
    }

    const verdict = await consumeOtp(pending.userId, pending.purpose, parsed.data.code);

    if (!verdict.ok) {
      switch (verdict.reason) {
        case 'expired':
        case 'no_code':
          return fail(400, 'That code has expired. Request a new one.');
        case 'too_many_attempts':
          await clearPending();
          return fail(429, 'Too many incorrect attempts. Please sign in again.');
        case 'mismatch':
          return fail(400, 'That code is not correct.');
      }
    }

    const user = await prisma.user.findUnique({
      where: { id: pending.userId },
      select: { id: true, email: true, emailVerifiedAt: true },
    });
    if (!user) {
      await clearPending();
      return fail(401, 'Your verification session expired. Please sign in again.');
    }

    if (!user.emailVerifiedAt) {
      await prisma.user.update({
        where: { id: user.id },
        data: { emailVerifiedAt: new Date() },
      });
    }

    // Issues a brand-new JWT on every login — that is the rotation requirement.
    await startSession({ userId: user.id, email: user.email });

    return ok({ ok: true, next: '/dashboard' });
  } catch (err) {
    return serverError('verify', err);
  }
}
