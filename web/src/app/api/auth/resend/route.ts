import { prisma } from '@/lib/db';
import { fail, ok, serverError } from '@/lib/http';
import { checkSendRate, issueOtp } from '@/lib/auth/otp';
import { getPending } from '@/lib/auth/session';
import { sendOtpEmail } from '@/lib/mailer';

export const runtime = 'nodejs';

/** POST /api/auth/resend — re-issue the code for the current pending challenge. */
export async function POST() {
  try {
    const pending = await getPending();
    if (!pending) {
      return fail(401, 'Your verification session expired. Please sign in again.');
    }

    const user = await prisma.user.findUnique({
      where: { id: pending.userId },
      select: { id: true, email: true },
    });
    if (!user) {
      return fail(401, 'Your verification session expired. Please sign in again.');
    }

    const gate = await checkSendRate(user.id);
    if (!gate.allowed) {
      return fail(429, `Please wait ${gate.retryAfterSeconds} seconds before requesting another code.`);
    }

    const code = await issueOtp(user.id, pending.purpose);
    await sendOtpEmail(user.email, code, pending.purpose);

    return ok({ ok: true });
  } catch (err) {
    return serverError('resend', err);
  }
}
