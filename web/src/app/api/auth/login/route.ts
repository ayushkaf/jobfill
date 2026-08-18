import { prisma } from '@/lib/db';
import { fail, ok, readJson, serverError } from '@/lib/http';
import { burnPasswordTime, verifyPassword } from '@/lib/auth/password';
import { checkSendRate, issueOtp } from '@/lib/auth/otp';
import { startPending } from '@/lib/auth/session';
import { sendOtpEmail } from '@/lib/mailer';
import { loginSchema } from '@/lib/validation/auth';
import { ipLimitKey } from '@/lib/net/client-ip';
import {
  AUTH_IP_RULE,
  LOGIN_FAIL_RULE,
  clearLimit,
  consumeLimit,
  peekLimit,
} from '@/lib/net/rate-limit';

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

  // Per-IP ceiling on the unauthenticated surface. Skipped entirely when the IP
  // cannot be trusted — see ipLimitKey(), which returns null rather than letting
  // every untrusted request share one bucket.
  const ipKey = ipLimitKey(req.headers);
  if (ipKey) {
    const ipGate = consumeLimit(`${ipKey}:auth`, AUTH_IP_RULE);
    if (!ipGate.allowed) {
      return fail(429, `Too many attempts. Try again in ${ipGate.retryAfterSeconds} seconds.`);
    }
  }

  /**
   * Account-keyed lockout on FAILED attempts, checked before the password is
   * verified and returned whether or not the password is correct. Without it
   * this endpoint is an unthrottled credential oracle: 200 means the password
   * was right, 401 means it was wrong, and nothing limits how fast you ask.
   * Only failures are counted, so ordinary use never approaches the limit.
   */
  const failKey = `login-fail:${email}`;
  const locked = peekLimit(failKey, LOGIN_FAIL_RULE);
  if (!locked.allowed) {
    return fail(429, `Too many failed attempts. Try again in ${locked.retryAfterSeconds} seconds.`);
  }

  try {
    const user = await prisma.user.findUnique({
      where: { email },
      select: { id: true, passwordHash: true, emailVerifiedAt: true, disabledAt: true },
    });

    if (!user) {
      // Spend comparable time so response latency does not reveal that the
      // address is unknown.
      await burnPasswordTime(password);
      consumeLimit(failKey, LOGIN_FAIL_RULE);
      return fail(401, INVALID);
    }

    if (!(await verifyPassword(password, user.passwordHash))) {
      consumeLimit(failKey, LOGIN_FAIL_RULE);
      return fail(401, INVALID);
    }

    /**
     * Reachable only with the CORRECT password, which is the whole point of its
     * position: answering "this account is disabled" before the password is
     * proven would hand out a disabled-account enumeration oracle. Placed above
     * checkSendRate/issueOtp so a banned account can no longer drive the server
     * into sending it mail on demand.
     */
    if (user.disabledAt) {
      return fail(403, 'This account has been disabled. Contact support if you believe this is a mistake.');
    }

    // The password was right and the account is usable — retire the failure
    // history so an earlier typo streak cannot lock out a legitimate session.
    clearLimit(failKey);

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
