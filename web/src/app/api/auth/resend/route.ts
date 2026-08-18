import { prisma } from '@/lib/db';
import { fail, ok, serverError } from '@/lib/http';
import { checkSendRate, issueOtp } from '@/lib/auth/otp';
import { getPending } from '@/lib/auth/session';
import { sendOtpEmail } from '@/lib/mailer';
import { ipLimitKey } from '@/lib/net/client-ip';
import { AUTH_IP_RULE, consumeLimit } from '@/lib/net/rate-limit';

export const runtime = 'nodejs';

/** POST /api/auth/resend — re-issue the code for the current pending challenge. */
export async function POST(req: Request) {
  const ipKey = ipLimitKey(req.headers);
  if (ipKey) {
    const ipGate = consumeLimit(`${ipKey}:auth`, AUTH_IP_RULE);
    if (!ipGate.allowed) {
      return fail(429, `Too many attempts. Try again in ${ipGate.retryAfterSeconds} seconds.`);
    }
  }

  try {
    const pending = await getPending();
    if (!pending) {
      return fail(401, 'Your verification session expired. Please sign in again.');
    }

    const user = await prisma.user.findUnique({
      where: { id: pending.userId },
      select: { id: true, email: true, disabledAt: true },
    });
    if (!user) {
      return fail(401, 'Your verification session expired. Please sign in again.');
    }

    // Checked before checkSendRate/issueOtp: a disabled account must not be able
    // to make the server send it mail, which is both a cost channel and a way to
    // keep a banned user in an otherwise-invisible login loop.
    if (user.disabledAt) {
      return fail(403, 'This account has been disabled.');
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
