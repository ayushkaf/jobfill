import { fail, ok, serverError } from '@/lib/http';
import { requireUserApi } from '@/lib/auth/session';
import { activateProfile } from '@/lib/profiles';

export const runtime = 'nodejs';

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/profiles/:id/activate — exactly one profile per user stays active. */
export async function POST(_req: Request, { params }: Ctx) {
  try {
    const user = await requireUserApi();
    if (!user) return fail(401, 'Please sign in.');

    const { id } = await params;
    if (!(await activateProfile(user.id, id))) return fail(404, 'Profile not found.');

    return ok({ ok: true });
  } catch (err) {
    return serverError('profiles.activate', err);
  }
}
