import { fail, ok, serverError } from '@/lib/http';
import { requireUserApi } from '@/lib/auth/session';
import { revokeToken } from '@/lib/ext/tokens';

export const runtime = 'nodejs';

type Ctx = { params: Promise<{ id: string }> };

export async function DELETE(_req: Request, { params }: Ctx) {
  try {
    const user = await requireUserApi();
    if (!user) return fail(401, 'Please sign in.');

    const { id } = await params;
    if (!(await revokeToken(user.id, id))) return fail(404, 'Token not found.');

    return ok({ ok: true });
  } catch (err) {
    return serverError('tokens.revoke', err);
  }
}
