import { prisma } from '@/lib/db';
import { fail, ok, readJson, serverError } from '@/lib/http';
import { hashPassword, verifyPassword } from '@/lib/auth/password';
import { requireUserApi, startSession } from '@/lib/auth/session';
import { sendPasswordChangedEmail } from '@/lib/mailer';
import { changePasswordSchema } from '@/lib/validation/auth';

export const runtime = 'nodejs';

/** POST /api/account/password — change password while signed in. */
export async function POST(req: Request) {
  const parsed = await readJson(req, changePasswordSchema);
  if (!parsed.ok) return parsed.response;

  try {
    const user = await requireUserApi();
    if (!user) return fail(401, 'Please sign in.');

    const record = await prisma.user.findUnique({
      where: { id: user.id },
      select: { passwordHash: true },
    });
    if (!record) return fail(401, 'Please sign in.');

    if (!(await verifyPassword(parsed.data.currentPassword, record.passwordHash))) {
      return fail(400, 'Your current password is not correct.', {
        currentPassword: 'Your current password is not correct.',
      });
    }

    await prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: await hashPassword(parsed.data.newPassword) },
    });

    // Fresh JWT so the old cookie value stops being the one in play.
    await startSession({ userId: user.id, email: user.email });
    await sendPasswordChangedEmail(user.email);

    return ok({ ok: true });
  } catch (err) {
    return serverError('change-password', err);
  }
}
