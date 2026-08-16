import { prisma } from '@/lib/db';
import { fail, ok, readJson, serverError } from '@/lib/http';
import { burnPasswordTime, verifyPassword } from '@/lib/auth/password';
import { checkSendRate, issueOtp } from '@/lib/auth/otp';
import { startPending } from '@/lib/auth/session';
import { sendOtpEmail } from '@/lib/mailer';
import { loginSchema } from '@/lib/validation/auth';

export const runtime = 'nodejs';

const INVALID = 'Invalid email or password.';

/**
 * POST /api/auth/login — first factor.
 *
 * A correct password does not sign you in; it earns a pending cookie and an
 * emailed code. The session is only issued by /api/auth/verify.
 */
export async function POST(req: Request) {
  const parsed = await readJson(req, loginSchema);
  if (!parsed.ok) return parsed.response;

  const { email, password } = parsed.data;

  try {
    const user = await prisma.user.findUnique({
      where: { email },
      select: { id: true, passwordHash: true, emailVerifiedAt: true },
    });

    if (!user) {
      // Spend comparable time so response latency does not reveal that the
      // address is unknown.
      await burnPasswordTime(password);
      return fail(401, INVALID);
    }

    if (!(await verifyPassword(password, user.passwordHash))) {
      return fail(401, INVALID);
    }

    // An unverified account logging in just resumes its signup verification.
    const purpose = user.emailVerifiedAt ? 'login' : 'signup';

    const gate = await checkSendRate(user.id);
    if (!gate.allowed) {
      return fail(
        429,
        `Too many codes requested. Try again in ${gate.retryAfterSeconds} seconds.`,
      );
    }

    const code = await issueOtp(user.id, purpose);
    await sendOtpEmail(email, code, purpose);
    await startPending({ userId: user.id, email, purpose });

    return ok({ ok: true, next: '/verify' });
  } catch (err) {
    return serverError('login', err);
  }
}
