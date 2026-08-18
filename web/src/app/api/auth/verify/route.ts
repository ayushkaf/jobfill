import { prisma } from '@/lib/db';
import { fail, ok, readJson, serverError } from '@/lib/http';
import { consumeOtp } from '@/lib/auth/otp';
import { clearPending, getPending, startSession } from '@/lib/auth/session';
import { verifySchema } from '@/lib/validation/auth';
import { ipLimitKey } from '@/lib/net/client-ip';
import { AUTH_IP_RULE, consumeLimit } from '@/lib/net/rate-limit';
import { auditIp } from '@/lib/net/client-ip';
import { AUDIT_ACTIONS, auditAppend } from '@/lib/admin/audit';

export const runtime = 'nodejs';

/**
 * POST /api/auth/verify — second factor. Consumes the code and issues the
 * session. The user id comes from the signed pending cookie, never the body,
 * so this cannot be pointed at an arbitrary account.
 */
export async function POST(req: Request) {
  const parsed = await readJson(req, verifySchema);
  if (!parsed.ok) return parsed.response;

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
      select: { id: true, email: true, emailVerifiedAt: true, disabledAt: true, role: true },
    });
    if (!user) {
      await clearPending();
      return fail(401, 'Your verification session expired. Please sign in again.');
    }

    // A correct second factor must still not mint a session for a banned
    // account. Without this the session is issued and then dies at the guard in
    // session.ts, producing the silent /login <-> /dashboard redirect loop.
    if (user.disabledAt) {
      await clearPending();
      return fail(403, 'This account has been disabled.');
    }

    if (!user.emailVerifiedAt) {
      await prisma.user.update({
        where: { id: user.id },
        data: { emailVerifiedAt: new Date() },
      });
    }

    // Issues a brand-new JWT on every login — that is the rotation requirement.
    await startSession({ userId: user.id, email: user.email });

    /**
     * An admin reaching an authenticated session is an auditable event.
     *
     * AUDIT_ACTIONS.ADMIN_SIGNED_IN was declared in the action vocabulary with
     * no writer anywhere in the codebase, which is worse than having no entry
     * at all: a reader auditing the vocabulary would conclude admin sign-ins
     * were recorded. This is the writer.
     *
     * Emitted after the session is minted so it records a sign-in that actually
     * completed, and deliberately not fatal — a failure to write the trail must
     * not lock an administrator out of the system they are needed to operate.
     */
    if (user.role === 'admin') {
      try {
        await auditAppend({
          actor: { userId: user.id, email: user.email, role: user.role },
          action: AUDIT_ACTIONS.ADMIN_SIGNED_IN,
          targetType: 'user',
          targetId: user.id,
          targetLabel: user.email,
          ip: auditIp(req.headers),
          userAgent: req.headers.get('user-agent'),
        });
      } catch (auditErr) {
        console.error('[jobfill] admin sign-in audit write failed:', auditErr);
      }
    }

    return ok({ ok: true, next: '/dashboard' });
  } catch (err) {
    return serverError('verify', err);
  }
}
