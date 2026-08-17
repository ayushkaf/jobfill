import { randomUUID } from 'node:crypto';
import { prisma } from '@/lib/db';
import { fail, ok, readJson, serverError } from '@/lib/http';
import { hashPassword } from '@/lib/auth/password';
import { checkSendRate, issueOtp } from '@/lib/auth/otp';
import { claimMailSlot } from '@/lib/auth/mail-throttle';
import { startPending } from '@/lib/auth/session';
import { sendAccountExistsEmail, sendOtpEmail } from '@/lib/mailer';
import { registerSchema } from '@/lib/validation/auth';

export const runtime = 'nodejs';

/**
 * POST /api/auth/register — step 1 of signup.
 *
 * Always answers with the same generic body so this endpoint cannot be used to
 * enumerate which email addresses have accounts. The three branches below
 * differ only in what gets emailed.
 */
export async function POST(req: Request) {
  const parsed = await readJson(req, registerSchema);
  if (!parsed.ok) return parsed.response;

  const { email, password } = parsed.data;
  const generic = ok({ ok: true, next: '/verify' });

  try {
    const existing = await prisma.user.findUnique({
      where: { email },
      select: { id: true, emailVerifiedAt: true },
    });

    // Branch 1 — already a verified account. Say nothing here; tell the real
    // owner by email and let them log in.
    if (existing?.emailVerifiedAt) {
      // Throttled per address, separately from the OTP budget. Without this
      // the branch is a mail cannon: unlimited notices to any registered
      // address from an unauthenticated caller. Counting it against OtpCode
      // instead would be worse — it would let an attacker starve the victim of
      // their own login codes.
      if (await claimMailSlot(email, 'account-exists')) {
        await sendAccountExistsEmail(email);
      }

      // The pending cookie here is a DECOY, bound to an id that does not exist.
      //
      // It must be issued, or the presence of a Set-Cookie header would itself
      // reveal which addresses have verified accounts — the enumeration leak
      // this branch exists to prevent. But it must not be bound to the real
      // user: anyone who knows an email could otherwise POST /register with
      // any password, receive a pending cookie for that account, and drive
      // /resend to mail OTPs to the victim on demand. No credential was
      // checked, so this branch must grant nothing.
      //
      // A non-existent subject fails closed everywhere downstream: /verify and
      // /resend both look the user up by id and 401 when it is missing.
      await startPending({
        userId: `decoy-${randomUUID()}`,
        email,
        purpose: 'signup',
      });
      return generic;
    }

    // Branch 2 — signup was started before but never confirmed. Reclaim it:
    // an unverified record proves nobody controls that inbox yet, so resetting
    // the password on it is safe and lets an interrupted signup resume.
    const user = existing
      ? await prisma.user.update({
          where: { id: existing.id },
          data: { passwordHash: await hashPassword(password) },
          select: { id: true },
        })
      : // Branch 3 — genuinely new.
        await prisma.user.create({
          data: { email, passwordHash: await hashPassword(password) },
          select: { id: true },
        });

    const gate = await checkSendRate(user.id);
    if (!gate.allowed) {
      // Registering twice inside the throttle window would otherwise hand out a
      // pending cookie with no code behind it, stranding the user on /verify
      // with a code that was never sent. Say so instead.
      return fail(
        429,
        `A code was already sent. Check your email, or try again in ${gate.retryAfterSeconds} seconds.`,
      );
    }

    const code = await issueOtp(user.id, 'signup');
    await sendOtpEmail(email, code, 'signup');

    await startPending({ userId: user.id, email, purpose: 'signup' });
    return generic;
  } catch (err) {
    return serverError('register', err);
  }
}
